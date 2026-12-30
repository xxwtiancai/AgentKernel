"""Exercise the installed wheel outside the checkout."""

import asyncio
import unittest

from agentkernel_scheduler import Scheduler


class SchedulerTests(unittest.IsolatedAsyncioTestCase):
    async def test_one_session_can_fill_capacity_and_late_session_gets_a_turn(self):
        q = Scheduler(2)
        gate = asyncio.Event()
        order = []

        async def task(name, wait=False):
            order.append(name)
            if wait:
                await gate.wait()
            return name

        async def submit(key, name, wait=False):
            return await q.run(key, task, name, wait=wait)

        jobs = [asyncio.create_task(submit("A", f"a{i}", True)) for i in range(2)]
        jobs += [asyncio.create_task(submit(name[0], name)) for name in ("A2", "A3", "B0", "B1")]
        await asyncio.sleep(0)
        self.assertEqual(order, ["a0", "a1"])
        self.assertEqual(q.status(), {"limit": 2, "used": 2, "running": 2, "waiting": 4})
        gate.set()
        values = await asyncio.wait_for(asyncio.gather(*jobs), 5)
        self.assertEqual(values, ["a0", "a1", "A2", "A3", "B0", "B1"])
        self.assertEqual(order, ["a0", "a1", "B0", "A2", "B1", "A3"])
        self.assertEqual(q.status()["used"], 0)

    async def test_cancel_waiting_and_newly_granted(self):
        q = Scheduler(1)
        gate = asyncio.Event()
        holder = asyncio.create_task(q.run("active", gate.wait))
        invoked = asyncio.Event()

        async def unwanted():
            invoked.set()

        queued = asyncio.create_task(q.run("queued", unwanted))
        granted = asyncio.create_task(q.run("granted", unwanted))
        await asyncio.sleep(0)
        queued.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await queued
        self.assertEqual(q.status()["waiting"], 1)
        q.resize(2)
        self.assertEqual(q.status()["running"], 2)
        granted.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await granted
        self.assertFalse(invoked.is_set())
        self.assertEqual(q.status()["used"], 1)
        gate.set()
        await holder
        async with q.slot("after", weight=2):
            self.assertEqual(q.status()["used"], 2)

    async def test_exception_cancellation_and_recursion(self):
        q = Scheduler(1)

        async def fail():
            raise KeyError("original")

        with self.assertRaisesRegex(KeyError, "original"):
            await q.run("agent", fail)
        async with q.slot("outer"):
            with self.assertRaisesRegex(RuntimeError, "nested"):
                await asyncio.wait_for(q.run("inner", fail), 1)
        cleanup = asyncio.Event()

        async def blocked():
            try:
                await asyncio.Event().wait()
            finally:
                cleanup.set()

        job = asyncio.create_task(q.run("a", blocked))
        await asyncio.sleep(0)
        job.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await job
        self.assertTrue(cleanup.is_set())
        self.assertEqual(q.status()["used"], 0)

    async def test_cross_context_exit_releases_and_resize_stays_on_owner_loop(self):
        q = Scheduler(1)
        cm = q.slot("agent")
        await asyncio.create_task(cm.__aenter__())
        with self.assertRaises(ValueError):
            await cm.__aexit__(None, None, None)
        self.assertEqual(q.status()["used"], 0)
        with self.assertRaises(RuntimeError):
            await asyncio.to_thread(q.resize, 3)
        async with q.slot("after"):
            self.assertEqual(q.status()["limit"], 1)

    async def test_weighted_admission_resize_and_input_validation(self):
        for invalid in (0, -1, True, 1.5):
            with self.assertRaises(ValueError):
                Scheduler(invalid)
        q = Scheduler(3)
        with self.assertRaises(ValueError):
            await q.run(" ", asyncio.sleep, 0)
        with self.assertRaises(ValueError):
            await q.run("a", asyncio.sleep, 0, weight=4)
        gate = asyncio.Event()
        first = asyncio.create_task(q.run("a", gate.wait, weight=2))
        heavy = asyncio.create_task(q.run("b", gate.wait, weight=2))
        light = asyncio.create_task(q.run("c", gate.wait))
        await asyncio.sleep(0)
        self.assertEqual(q.status()["waiting"], 2)
        with self.assertRaises(ValueError):
            q.resize(1)
        heavy.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await heavy
        await asyncio.sleep(0)
        self.assertEqual(q.status()["used"], 3)
        q.resize(1)
        self.assertEqual(q.status()["used"], 3)
        gate.set()
        await asyncio.gather(first, light)
        self.assertEqual(q.status(), dict(limit=1, running=0, used=0, waiting=0))
