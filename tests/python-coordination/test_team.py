"""Run against the installed Python wheel outside the repository."""

import asyncio
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path

from agentkernel_scheduler import Scheduler
from agentkernel_scheduler.coordination import Ask, Done, Job, Join, TaskError, Team, step


class Teams(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.path = Path(root.name) / "jobs.db"

    async def test_two_functions_and_stable_submission_across_restarts(self):
        writes = []

        async def edit(value):
            writes.append(value["file"])
            return {"path": value["file"], "kind": "ask", "status": None}

        agents = {"edit": edit, "review": lambda change: change["path"].endswith(".py")}
        async with Team(agents, path=self.path) as team:
            self.assertIsInstance(team.scheduler, Scheduler)
            data = {"file": "work.py", "rows": [0, None, "🌲"]}
            a, b = await asyncio.gather(
                team.delegate("edit", data, key="9007199254740993"),
                team.delegate("edit", dict(reversed(list(data.items()))), key="9007199254740993"),
            )
            self.assertEqual(a.id, b.id)
            data["file"] = "mutated"
            self.assertEqual((await a.result())["path"], "work.py")
            value = await b.result()
            value["path"] = "changed"
            self.assertIsNone((await a.result())["status"])
            self.assertEqual(team.inbox(), ())
            review = await team.delegate("review", await a.result())
            self.assertTrue(await review.result())
            with self.assertRaises(TaskError) as caught:
                await team.delegate("edit", data, key="9007199254740993")
            self.assertEqual(caught.exception.code, "conflict")
        async with Team(agents, path=self.path) as team:
            data["file"] = "work.py"
            restored = await team.delegate("edit", data, key="9007199254740993")
            self.assertEqual(restored.id, a.id)
            self.assertEqual((await restored.result())["path"], "work.py")
            self.assertTrue(await team.handle(review.id).result())
            self.assertEqual(writes, ["work.py"])

    async def test_reverse_answers_survive_reopen_and_preserve_identity(self):
        calls = []

        @step
        def review(turn):
            calls.append((turn.input, turn.attempt_id, turn.grant))
            if "ok" not in turn.answers:
                return Ask("ok", "Ship?")
            return Done(turn.input + turn.answers["ok"])

        async with Team({"review": review}, path=self.path) as team:
            first = await team.delegate("review", "X")
            second = await team.delegate("review", "Y")
            await team.drain()
            one, two = team.inbox()
            self.assertEqual((one.task_id, two.task_id), (first.id, second.id))
            self.assertNotEqual(one.id, two.id)
            self.assertEqual(one.text, two.text)
            self.assertEqual(team.inspect(first.id).status, "waiting")

        async with Team({"review": review}, path=self.path) as team:
            self.assertEqual(team.inbox(), (one, two))
            for crossed in (replace(two, id=one.id), replace(two, attempt_id=one.attempt_id),
                            replace(two, grant=one.grant), replace(two, scope="another")):
                with self.assertRaises(TaskError):
                    await team.reply(crossed, "wrong")
            await team.reply(two, "yes")
            await team.reply(two, "yes")
            self.assertEqual(await team.handle(second.id).result(), "Yyes")
            self.assertEqual(team.inbox(), (one,))
            with self.assertRaises(TaskError) as error:
                await team.reply(two, "no")
            self.assertEqual(error.exception.code, "conflict")
            await team.reply(one, "no")
            self.assertEqual(await team.handle(first.id).result(), "Xno")
            self.assertEqual(len({grant for _, _, grant in calls}), 4)
            self.assertEqual([attempt for label, attempt, _ in calls if label == "Y"], [two.attempt_id] * 2)

    async def test_join_uses_one_slot_and_duplicate_attempt_has_no_effect(self):
        history = []

        @step
        def lead(turn):
            history.append(("lead", turn.attempt_id, turn.grant))
            if turn.answers:
                return Done(turn.answers["build"] + "/" + turn.answers["read"])
            return Join({"read": Job("work", "review", after=("build",)),
                         "build": Job("work", "compile")})

        def work(text):
            history.append((text, team.scheduler.status()["used"]))
            return text.upper()

        async with Team({"lead": lead, "work": work}, concurrency=1) as team:
            task = await team.delegate("lead", "change")
            self.assertEqual(await asyncio.wait_for(task.result(), 3), "COMPILE/REVIEW")
            self.assertEqual(history[1:3], [("compile", 1), ("review", 1)])
            self.assertEqual(history[0][1], history[-1][1])
            self.assertNotEqual(history[0][2], history[-1][2])
            self.assertEqual(team.scheduler.status()["used"], 0)

    async def test_dependency_cycle_and_failed_callback_cannot_start_children(self):
        started = []

        @step
        def cycle(_):
            return Join({"a": Job("work", "x", ("b",)), "b": Job("work", "y", ("a",))})

        def fail(_):
            raise ValueError("business failure")

        async with Team({"cycle": cycle, "fail": fail, "work": started.append}) as team:
            broken = await team.delegate("cycle", "start")
            other = await team.delegate("fail", {})
            dependent = await team.delegate("work", "blocked", after=[other.id])
            for job, code in [(broken, "failed"), (other, "failed"), (dependent, "dependency_failed")]:
                with self.assertRaises(TaskError) as error:
                    await asyncio.wait_for(job.result(), 3)
                self.assertEqual(error.exception.code, code)
            self.assertEqual(started, [])

    async def test_failed_join_still_owns_sibling_question_after_reopen(self):
        @step
        def lead(_):
            return Join({"review": Job("ask", "Ship?"), "build": Job("fail", "compile")})

        def fail(_):
            raise ValueError("broken")

        calls = []
        agents = {"lead": lead, "ask": step(lambda turn: Ask("q", turn.input)),
                  "fail": fail, "work": calls.append}
        async with Team(agents, path=self.path) as team:
            root = await team.delegate("lead", "start")
            later = await team.delegate("work", "release", after=[root.id])
            await team.drain()
            question, = team.inbox()
        async with Team(agents, path=self.path) as team:
            for key in (root.id, later.id):
                self.assertEqual(team.inspect(key).status, "blocked")
                with self.assertRaises(TaskError) as error:
                    await asyncio.wait_for(team.handle(key).result(), 3)
                self.assertEqual((error.exception.code, error.exception.task_id), ("dependency_failed", key))
            self.assertEqual(await team.handle(root.id).cancel(), "cancelled")
            self.assertEqual(team.inspect(question.task_id).status, "cancelled")
            self.assertEqual(team.inbox(), ())
        async with Team(agents, path=self.path) as team:
            with self.assertRaises(TaskError) as error:
                await team.handle(root.id).result()
            self.assertEqual(error.exception.code, "cancelled")
            with self.assertRaises(TaskError) as stale:
                await team.reply(question, "late")
            self.assertEqual(stale.exception.code, "stale")
            self.assertEqual(team.inspect(later.id).status, "blocked")
            self.assertEqual(calls, [])

    async def test_callback_sqlite_error_is_local_to_the_task(self):
        async def insert(_):
            await asyncio.sleep(0)
            raise sqlite3.IntegrityError("duplicate")

        agents = {"insert": insert, "other": str.upper}
        async with Team(agents, path=self.path) as team:
            failed = await team.delegate("insert", "item")
            other = await team.delegate("other", "ready")
            with self.assertRaises(TaskError) as error:
                await asyncio.wait_for(failed.result(), 3)
            self.assertEqual(error.exception.code, "failed")
            self.assertIsInstance(error.exception.__cause__, sqlite3.IntegrityError)
            self.assertEqual(await asyncio.wait_for(other.result(), 3), "READY")
        async with Team(agents, path=self.path) as team:
            self.assertEqual(team.inspect(failed.id).status, "failed")
            self.assertEqual(await team.handle(other.id).result(), "READY")

    async def test_lost_storage_commit_keeps_completed_effect_uncertain(self):
        effects = []

        def write(item):
            effects.append(item)
            return "stored-receipt"

        agents = {"write": write}
        async with Team(agents, path=self.path):
            pass
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("""
                CREATE TRIGGER lose_receipt BEFORE UPDATE ON agentkernel_python_teams
                WHEN instr(NEW.data, 'stored-receipt') > 0
                BEGIN SELECT RAISE(ABORT, 'receipt rejected'); END
            """)
        with self.assertRaises(sqlite3.IntegrityError):
            async with Team(agents, path=self.path) as team:
                task = await team.delegate("write", "order")
                await asyncio.wait_for(task.result(), 3)
        async with Team(agents, path=self.path) as team:
            self.assertEqual(team.inspect(task.id).status, "uncertain")
            self.assertEqual(effects, ["order"])

    async def test_observer_cancellation_and_callback_exit_are_separate(self):
        entered = asyncio.Event()
        stopping = asyncio.Event()
        finish = asyncio.Event()
        calls = []

        async def worker(value):
            if value == "first":
                entered.set()
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    stopping.set()
                    await finish.wait()
                    calls.append("exit")
                    return "late"
            calls.append(value)
            return value

        async with Team({"worker": worker}) as team:
            job = await team.delegate("worker", "first")
            await asyncio.wait_for(entered.wait(), 3)
            later = await team.delegate("worker", "second")
            observer = asyncio.create_task(job.result())
            await asyncio.sleep(0)
            observer.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await observer
            self.assertFalse(stopping.is_set())
            stop = asyncio.create_task(job.cancel())
            try:
                await asyncio.wait_for(stopping.wait(), 3)
                self.assertEqual(team.inspect(job.id).status, "stopping")
                self.assertEqual(calls, [])
                self.assertEqual(team.scheduler.status()["used"], 1)
            finally:
                finish.set()
            await stop
            with self.assertRaises(TaskError) as error:
                await job.result()
            self.assertEqual(error.exception.code, "cancelled")
            self.assertEqual(await later.result(), "second")
            self.assertEqual(calls, ["exit", "second"])

    async def test_interrupted_turn_keeps_the_slot_until_exact_reconciliation(self):
        if os.environ.get("GITHUB_ACTIONS") != "true":
            self.fail("Use the isolated wheel consumer")
        effect = self.path.with_suffix(".json")
        child = subprocess.run([sys.executable, "-I", str(Path(__file__).with_name("interrupted.py")),
                                str(self.path), str(effect)], timeout=10, check=False)
        self.assertEqual(child.returncode, 73)
        evidence = json.loads(effect.read_text(encoding="utf-8"))
        calls = []

        @step
        def issue(turn):
            calls.append(turn.input)
            return Done("next")

        async with Team({"issue": issue}, path=self.path) as team:
            first = await team.delegate("issue", "one", key="request")
            self.assertEqual(first.id, evidence["id"])
            self.assertEqual(team.inspect(first.id).status, "uncertain")
            with self.assertRaises(TaskError) as error:
                await first.result()
            self.assertEqual(error.exception.code, "uncertain")
            later = await team.delegate("issue", "two")
            await asyncio.sleep(0)
            self.assertEqual(calls, [])
            with self.assertRaises(TaskError):
                team.reconcile(first.id, evidence["attempt"], "other", "succeeded", "already done")
            team.reconcile(first.id, evidence["attempt"], evidence["grant"], "succeeded", "already done")
            self.assertEqual(await first.result(), "already done")
            self.assertEqual(await asyncio.wait_for(later.result(), 3), "next")
            self.assertEqual(calls, ["two"])
        with self.assertRaises(TaskError):
            Team({"issue": str}, path=self.path)

    async def test_active_writer_excludes_another_handle(self):
        async with Team({"edit": str}, path=self.path):
            with self.assertRaises(sqlite3.OperationalError):
                Team({"edit": str}, path=self.path)

    async def test_cancelled_root_cannot_resume_by_answering_its_child(self):
        @step
        def parent(turn):
            if not turn.answers:
                return Join({"reply": Job("child", turn.input)})
            return Done(turn.answers["reply"])

        @step
        def child(turn):
            return Ask("answer", turn.input)

        agents = {"parent": parent, "child": child}
        async with Team(agents, path=self.path) as team:
            root = await team.delegate("parent", "ready?")
            await team.drain()
            question, = team.inbox()
            self.assertNotEqual(root.id, question.task_id)
            self.assertEqual(await root.cancel(), "cancelled")
            self.assertEqual(team.inbox(), ())
        async with Team(agents, path=self.path) as team:
            with self.assertRaises(TaskError):
                await team.reply(question, "too late")
            self.assertEqual(team.inspect(root.id).status, "cancelled")
            self.assertEqual(team.inspect(question.task_id).status, "cancelled")
