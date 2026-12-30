import test from "node:test";
import assert from "node:assert/strict";
import { Scheduler } from "agentkernel-scheduler";

function gate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

test("FIFO per session, full utilization and turns for late arrivals", async () => {
  const q = new Scheduler(2);
  const barrier = gate();
  const started = [];
  const jobs = ["A0", "A1", "A2", "A3", "B0", "B1"].map(name =>
    q.run(name[0], async () => {
      started.push(name);
      if (name === "A0" || name === "A1") await barrier.promise;
      return name;
    }));
  await Promise.resolve();
  assert.deepEqual(started, ["A0", "A1"]);
  assert.deepEqual(q.status(), { limit: 2, used: 2, running: 2, waiting: 4 });
  barrier.release();
  assert.deepEqual(await Promise.all(jobs), ["A0", "A1", "A2", "A3", "B0", "B1"]);
  assert.deepEqual(started, ["A0", "A1", "B0", "A2", "B1", "A3"]);
  assert.equal(q.status().used, 0);
});

test("abort before and immediately after a grant never invokes the callback", async () => {
  const q = new Scheduler(1);
  const barrier = gate();
  const first = q.run("active", () => barrier.promise);
  let calls = 0;
  for (const resize of [false, true]) {
    const abort = new AbortController();
    const next = q.run("next", () => ++calls, { signal: abort.signal });
    if (resize) q.resize(2);
    abort.abort();
    await assert.rejects(next, { name: "AbortError" });
  }
  assert.equal(calls, 0);
  assert.equal(q.status().used, 1);
  barrier.release();
  await first;
});

test("callback failure and nested submissions release capacity", async () => {
  const q = new Scheduler(1);
  const problem = new Error("original");
  await assert.rejects(q.run("x", () => { throw problem; }), err => err === problem);
  await assert.rejects(q.run("a", () => q.run("b", () => 1)), /nested/);
  assert.equal(await q.run("c", () => 42), 42);
  assert.equal(q.status().used, 0);
});

test("a running callback retains its permits until it settles", async () => {
  const q = new Scheduler(3);
  const barrier = gate();
  const abort = new AbortController();
  const first = q.run("a", async signal => {
    assert.equal(signal, abort.signal);
    await barrier.promise;
  }, { weight: 2, signal: abort.signal });
  await Promise.resolve();
  abort.abort();
  const cancel = new AbortController();
  const heavy = q.run("b", () => 2, { weight: 2, signal: cancel.signal });
  const light = q.run("c", () => barrier.promise);
  assert.equal(q.status().waiting, 2);
  assert.throws(() => q.resize(1), RangeError);
  cancel.abort();
  await assert.rejects(heavy, { name: "AbortError" });
  assert.equal(q.status().used, 3);
  q.resize(1);
  assert.equal(q.status().used, 3);
  barrier.release();
  await Promise.all([first, light]);
  assert.deepEqual(q.status(), { limit: 1, used: 0, running: 0, waiting: 0 });
  for (const n of [0, -1, 1.5, true, Infinity]) assert.throws(() => new Scheduler(n));
  await assert.rejects(q.run(" ", () => 42));
  await assert.rejects(q.run("a", () => 42, { weight: 2 }));
});

test("P48.E03 a full waiting list never denies an immediate slot to a different tenant", async () => {
  for (const maxWaiting of [0, 1]) {
    const q = new Scheduler(2, { perSession: 1, maxWaiting });
    const block = gate(), started = [];
    const submit = name => q.run(name[0], async () => {
      started.push(name);
      await block.promise;
    });
    const a = submit("A1"), waiting = maxWaiting ? submit("A2") : undefined;
    await assert.rejects(submit("A3"), { code: "queue_full" });
    const b = submit("B1");
    await assert.rejects(submit("C1"), { code: "queue_full" });
    assert.deepEqual(started, ["A1", "B1"]);
    assert.deepEqual(q.status(), { limit: 2, used: 2, running: 2, waiting: maxWaiting });
    block.release();
    await Promise.all([a, b, waiting]);
    assert.deepEqual(started, maxWaiting ? ["A1", "B1", "A2"] : ["A1", "B1"]);
  }
});

test("P48.X per-session waiting limits leave room for the other session", async () => {
  const q = new Scheduler(1, { maxWaiting: 2, maxWaitingPerSession: 1 });
  const active = gate(), starts = [];
  const first = q.run("A", () => active.promise);
  const next = q.run("A", () => starts.push("A2"));
  await assert.rejects(q.run("A", () => starts.push("A3")), { code: "queue_full" });
  const other = q.run("B", () => starts.push("B1"));
  active.release();
  await Promise.all([first, next, other]);
  assert.deepEqual(starts, ["B1", "A2"]);
});

test("P48.S an expired wait never starts or cancels a running callback", async () => {
  const q = new Scheduler(1, { maxWaiting: 1, waitTimeoutMs: 35 });
  const hold = gate(), controller = new AbortController();
  let calls = 0;
  const first = q.run("A", () => hold.promise, { signal: controller.signal });
  await assert.rejects(q.run("B", () => ++calls), { code: "queue_timeout" });
  assert.equal(q.status().running, 1);
  assert.equal(q.status().waiting, 0);
  assert.equal(controller.signal.aborted, false);
  const last = q.run("C", () => ++calls);
  hold.release();
  await first;
  assert.equal(await last, 1);
});

test("P48.E03 grant rechecks elapsed waiting time before a delayed timer can fire", async () => {
  const q = new Scheduler(1, { maxWaiting: 1, waitTimeoutMs: 25 });
  const held = gate();
  const first = q.run("A", () => held.promise);
  let called = false;
  const expired = assert.rejects(q.run("B", () => { called = true; }), { code: "queue_timeout" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  held.release();
  await Promise.all([first, expired]);
  assert.equal(called, false);
});

test("P48 limits are validated and callback errors return both capacity and the session slot", async () => {
  for (const options of [{ perSession: 0 }, { maxWaiting: -1 }, { maxWaitingPerSession: 1.5 },
    { waitTimeoutMs: 0 }, { waitTimeoutMs: 2 ** 31 }]) assert.throws(() => new Scheduler(1, options), RangeError);
  const q = new Scheduler(2, { perSession: 1, maxWaiting: 1 });
  const fault = new Error("failed operation");
  const fail = q.run("same", () => { throw fault; });
  const next = q.run("same", () => 2);
  await assert.rejects(fail, err => err === fault);
  assert.equal(await next, 2);
  assert.deepEqual(q.status(), { limit: 2, used: 0, running: 0, waiting: 0 });
});

test("P48 a full first lane cannot hide another eligible lane from rotation", async () => {
  const q = new Scheduler(2, { perSession: 1 });
  const a = gate(), b = gate(), c = gate(), started = [];
  const first = q.run("A", () => a.promise);
  const second = q.run("B", () => b.promise);
  const backlog = [q.run("A", () => started.push("A")), q.run("B", () => started.push("B")),
    q.run("C", () => { started.push("C"); return c.promise; })];
  b.release();
  await second;
  assert.deepEqual(started, ["C"]);
  c.release();
  a.release();
  await Promise.all([first, ...backlog]);
});

test("P48 waiting caps and resizing ignore an overdue ticket before its timer is serviced", async () => {
  const q = new Scheduler(2, { maxWaiting: 1, waitTimeoutMs: 25 });
  const barrier = gate();
  const first = q.run("A", () => barrier.promise, { weight: 2 });
  const expired = assert.rejects(q.run("B", () => assert.fail("overdue"), { weight: 2 }), { code: "queue_timeout" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  const next = q.run("C", () => 9);
  q.resize(1);
  assert.equal(q.status().waiting, 1);
  barrier.release();
  assert.equal(await next, 9);
  await Promise.all([expired, first]);
});

test("P48 an overdue heavy job alone does not prevent a shrink", async () => {
  const q = new Scheduler(2, { waitTimeoutMs: 25 });
  const hold = gate();
  const first = q.run("A", () => hold.promise);
  const expired = assert.rejects(q.run("B", () => 2, { weight: 2 }), { code: "queue_timeout" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  q.resize(1);
  hold.release();
  await Promise.all([expired, first]);
});

test("aborting siblings never transiently grants a cancelled callback the last slot", async () => {
  const q = new Scheduler(2);
  const hold = gate(), controller = new AbortController();
  const first = q.run("A", () => hold.promise);
  const children = [2, 1].map(weight => assert.rejects(
    q.run("B" + weight, () => assert.fail("cancelled"), { signal: controller.signal, weight }),
    { name: "AbortError" }));
  controller.abort();
  assert.deepEqual(q.status(), { limit: 2, used: 1, running: 1, waiting: 0 });
  const other = q.run("D", () => "ok");
  assert.equal(q.status().running, 2);
  hold.release();
  await Promise.all([first, other, ...children]);
});

test("P48 rotate the previous winner behind all newly eligible tenants", async () => {
  const q = new Scheduler(1, { perSession: 1 });
  const hold = gate(), events = [];
  const first = q.run("A", () => hold.promise);
  const waiting = ["A", "B", "C", "D"].map(id => q.run(id, () => events.push(id)));
  hold.release();
  await Promise.all([first, ...waiting]);
  assert.deepEqual(events, ["B", "C", "D", "A"]);
});

test("P48 a rejected resize still wakes work behind an expired reservation", async () => {
  const q = new Scheduler(3, { waitTimeoutMs: 300 });
  const hold = gate();
  const first = q.run("A", () => hold.promise);
  const expired = assert.rejects(q.run("B", () => assert.fail("expired"), { weight: 3 }),
    { code: "queue_timeout" });
  const blocker = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(blocker, 0, 0, 200);
  const next = q.run("C", () => 7, { weight: 2 });
  assert.equal(q.status().waiting, 2);
  Atomics.wait(blocker, 0, 0, 130);
  assert.throws(() => q.resize(1), RangeError);
  assert.deepEqual(q.status(), { limit: 3, used: 3, running: 2, waiting: 0 });
  assert.equal(await next, 7);
  hold.release();
  await Promise.all([first, expired]);
});
