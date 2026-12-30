import test from "node:test";
import assert from "node:assert/strict";
import { selectWork } from "agentkernel-scheduler/v2";

const pool = (id, capacity, used = 0) => ({ id, capacity, used });
const need = (pool, units = 1) => ({ pool, units });
const one = [pool("global", 1)];
const work = (id, order, changes) => ({
  id, order, tenant: id[0], parent: id.slice(0, 2), enqueuedAtMs: 0, needs: [need("global")], ...changes,
});
const next = (requests, options, pools = one) => selectWork(requests, pools, { nowMs: 100, ...options });

test("C06 queue order is authoritative across domains, policy changes only the eligible winner", () => {
  const input = [work("B1", 2, { priority: 2 }), work("A1", 1), work("A2", 3, { deadlineMs: 10 })];
  const choose = policy => next(input, { policy }).selected;
  assert.equal(choose("fifo"), "A1");
  assert.equal(choose("priority"), "B1");
  assert.equal(choose("deadline"), "A2");
  assert.equal(next(input, { requested: "B1" }).selected, "B1");
  assert.equal(next(input, { requested: "gone" }).selected, undefined);
  input[0].blocked = "permission";
  assert.equal(next(input, { requested: "B1" }).selected, undefined);
  assert.equal(choose("priority"), "A1");
  assert.equal(next([work("A1", 1), work("B1", 2, { priority: 3, enqueuedAtMs: 100 })],
    { policy: "aging", agingMs: 10 }).selected, "A1");
});

test("F08 two domains take 100 opportunities each even if the input is always ordered by one caller", () => {
  const pending = [];
  for (const group of ["A", "B"]) for (let i = 0; i < 100; i++) {
    pending.push(work(group + (i % 2) + "/" + i, pending.length, { manual: group === "A" }));
  }
  let cursor;
  for (let i = 0; i < 200; i++) {
    const result = next(pending, { cursor });
    assert.deepEqual(next(pending, { cursor }), result);
    assert.equal(result.selected.slice(0, 2), (i % 2 ? "B" : "A") + (Math.floor(i / 2) % 2));
    cursor = JSON.parse(JSON.stringify(result.cursor));
    pending.splice(pending.findIndex(item => item.id === result.selected), 1);
  }
});

test("New tenants and manual work cannot jump ahead of the next existing group indefinitely", () => {
  const original = [work("A0a", 0), work("B0", 1), work("A0b", 2, { manual: true })];
  const first = next(original);
  assert.equal(first.selected, "A0b");
  const arrived = [work("C1", 4), work("A0c", 3, { manual: true }), ...original.slice(0, 2)];
  const second = next(arrived, { cursor: first.cursor });
  assert.equal(second.selected, "B0");
  assert.equal(next(arrived, { cursor: second.cursor }).selected, "A0a");
});

test("A large request waits a round and reserves its next release across both pools", () => {
  const big = work("A0", 0, { needs: [need("X", 2), need("Y", 2)] });
  const first = [big, work("B0", 1, { needs: [need("Y")] })];
  const pools = [pool("X", 2, 1), pool("Y", 2)];
  const step = next(first, {}, pools);
  assert.equal(step.selected, "B0");
  const second = [big, work("B1", 2, { needs: [need("Y")] })];
  const wait = next(second, { cursor: step.cursor }, pools);
  assert.equal(wait.selected, undefined);
  assert.ok(wait.reasons.some(r => r.code === "reserved" && r.id === "B1"));
  assert.equal(next(second, { cursor: step.cursor }, [pool("X", 2), pool("Y", 2)]).selected, "A0");
  assert.equal(next(second, { cursor: step.cursor }, [pool("X", 1), pool("Y", 2)]).selected, "B1");
});

test("A queue resident fails closed on every missing or exhausted dimension and survives shrink", () => {
  const workItem = work("A", 1, { needs: [need("global"), need("workspace")] });
  const check = limits => next([workItem], {}, limits);
  assert.equal(check(one).reasons[0].code, "missing_pool");
  assert.equal(check([...one, pool("workspace", 1, 3)]).reasons[0].code, "capacity");
  assert.equal(check([{ ...one[0], paused: true }, pool("workspace", null)]).reasons[0].code, "paused");
  assert.equal(check([pool("global", 0), pool("workspace", null)]).reasons[0].code, "unsatisfiable");
  assert.equal(check([pool("global", 3, 2), pool("workspace", null)]).selected, "A");
  assert.equal(next([work("A", 1, { expiresAtMs: 100 })]).reasons[0].code, "expired");
  assert.equal(next([work("A", 1, { readyAtMs: 101 })]).reasons[0].code, "delayed");
  assert.throws(() => next([work("A", 1, { needs: [need("global"), need("global")] })]));
  assert.throws(() => next([work("A", 1), work("B", 1)]));
  assert.throws(() => next([work("A", 1, { needs: [] })]));
  assert.throws(() => next([work("A", 1, { needs: [need("global", -1)] })]));
});

test("An indefinitely occupied pool cannot swallow the reservation of an independent group", () => {
  const queue = [work("A", 1, { needs: [need("X", 2)] }), work("C", 2, { needs: [need("Y", 2)] }),
    work("B", 3, { needs: [need("Y")] })];
  const limits = [pool("X", 2, 1), pool("Y", 2, 1)];
  const first = next(queue, {}, limits);
  assert.equal(first.selected, "B");
  assert.equal(next(queue, { cursor: first.cursor }, limits).selected, undefined);
  assert.equal(next(queue, { cursor: first.cursor }, [limits[0], pool("Y", 2)]).selected, "C");
});

test("A request for two different single slots survives alternating releases", () => {
  const joined = work("A", 1, { needs: [need("X"), need("Y")] });
  const first = next([joined, work("B", 2, { needs: [need("X")] })], {},
    [pool("X", 1), pool("Y", 1, 1)]);
  assert.equal(first.selected, "B");
  const queued = [joined, work("C", 3, { needs: [need("Y")] })];
  const options = { cursor: first.cursor };
  assert.equal(next(queued, options, [pool("X", 1, 1), pool("Y", 1)]).selected, undefined);
  assert.equal(next(queued, options, [pool("X", 1), pool("Y", 1)]).selected, "A");
});

test("Reservation protects capacity but cannot grant an extra turn to a tenant", () => {
  const queue = [
    work("A0-large", 1, { manual: true, needs: [need("global", 2)] }),
    work("B0-first", 2), work("A0-small", 3, { manual: true }),
    work("B0-next", 4), work("A0-ordinary", 5),
  ];
  let cursor;
  for (const [busy, expected] of [[2, "B0-first"], [2, "A0-small"], [0, "B0-next"], [0, "A0-ordinary"], [0, "A0-large"]]) {
    const result = next(queue, { cursor }, [pool("global", 3, busy)]);
    assert.equal(result.selected, expected);
    cursor = result.cursor;
    queue.splice(queue.findIndex(row => row.id === expected), 1);
  }
});

test("An old candidate watermark preserves a later parent and unrelated capacity protection", () => {
  const cursor = {
    tenants: ["B", "A"],
    parents: [{ tenant: "A", order: ["A1", "A0"], manual: ["A1"] }],
    waiting: [{ id: "B1", remaining: 0 }],
  };
  const late = work("B1", 3, { needs: [need("tree", 2)], deferred: true });
  const queue = [work("A0", 1), work("A1", 2, { deferred: true }), late];
  const result = next(queue, { cursor }, [...one, pool("tree", 2)]);
  assert.equal(result.selected, "A0");
  assert.deepEqual(result.cursor, cursor);
  assert.equal(next(queue, { cursor, requested: "A1" }).selected, undefined);
});
