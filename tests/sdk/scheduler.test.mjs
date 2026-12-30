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
