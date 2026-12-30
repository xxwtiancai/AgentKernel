import assert from "node:assert/strict";
import test from "node:test";
import { planCompletion } from "agentkernel-scheduler/v2";

const incoming = () => ({
  complete: true, pending: [], applied: [],
  task: { id: "second", parent: "owner", delivery: "unobserved", wake: "always" },
  parent: { id: "owner", live: true, open: true, nextGeneration: 4, batch: null },
  archived: false, deleted: false,
});
const reservation = () => ({
  generation: 3, message: "m", tasks: ["first"], record: null, run: null,
});
function bound() {
  const facts = incoming();
  facts.parent.batch = reservation();
  return facts;
}

test("TC07 only a fresh eligible cohort asks the host to allocate once", () => {
  const input = incoming();
  const copy = structuredClone(input);
  assert.deepEqual(planCompletion(input), { kind: "reserve", generation: 4, tasks: ["second"] });
  assert.deepEqual(input, copy);
  input.task.wake = "settled_only";
  assert.deepEqual(planCompletion(input), { kind: "suppress", state: "unchanged" });
  input.parent.live = false;
  assert.equal(planCompletion(input).kind, "reserve");
});

test("HT13 an uncommitted reservation accumulates siblings in the original order, idempotently", () => {
  const input = bound();
  input.pending = ["task", "run"];
  input.applied = ["task", "run"];
  Object.freeze(input.parent.batch.tasks);
  const result = planCompletion(input);
  assert.deepEqual(result, {
    kind: "merge", offer: true, generation: 3, message: "m", tasks: ["first", "second"],
  });
  input.parent.batch.tasks = result.tasks;
  assert.deepEqual(planCompletion(input), result);
  assert.equal(Object.isFrozen(result.tasks), true);
  assert.equal(Object.isFrozen(result), true);
});

test("HT04 a queued message may be extended but its run cannot be restarted", () => {
  const input = bound();
  const batch = input.parent.batch;
  batch.record = { id: "m", run: "delivery" };
  batch.run = { id: "delivery", queued: true, input: "m" };
  assert.deepEqual(planCompletion(input), {
    kind: "merge", offer: false, generation: 3, message: "m", tasks: ["first", "second"],
  });
  batch.run.input = "other";
  assert.deepEqual(planCompletion(input), { kind: "delay" });
  batch.run.queued = false;
  batch.run.input = "m";
  assert.deepEqual(planCompletion(input), { kind: "delay" });
  batch.run = null;
  assert.equal(planCompletion(input).offer, true);
});

test("HT04 final acknowledgments win even if the parent is archived or absent", () => {
  const input = bound();
  for (const field of ["archived", "deleted"]) {
    assert.deepEqual(planCompletion({ ...input, [field]: true }), { kind: "suppress", state: "disposed" });
  }
  input.parent.open = false;
  assert.deepEqual(planCompletion(input), { kind: "suppress", state: "disposed" });
  input.parent = null;
  assert.deepEqual(planCompletion(input), { kind: "suppress", state: "disposed" });
  for (const delivery of ["delivered", "acknowledged", "disposed"]) {
    input.task.delivery = delivery;
    assert.deepEqual(planCompletion(input), { kind: "suppress", state: "unchanged" });
  }
});

test("F14 incomplete, out-of-order, cross-parent or stale message evidence cannot nominate an action", () => {
  for (const change of [
    f => { f.complete = false; },
    f => { delete f.pending; },
    f => { delete f.applied; },
    f => { f.pending = ["a"]; },
    f => { f.pending = ["a", "b"]; f.applied = ["b", "a"]; },
    f => { f.pending = f.applied = ["a", "a"]; },
    f => { f.task.parent = "different"; },
    f => { f.parent.batch.record = { id: "stale", run: "r" }; },
    f => { f.parent.batch.run = { id: "r", queued: true, input: "m" }; },
    f => { f.parent.batch.record = { id: "m", run: "r" };
      f.parent.batch.run = { id: "other", queued: true, input: "m" }; },
    f => { delete f.parent.batch.record; },
    f => { delete f.parent.batch.run; },
    f => { delete f.parent.batch; },
    f => { f.parent.nextGeneration = 3; },
  ]) {
    const input = bound();
    change(input);
    assert.equal(planCompletion(input).kind, "unknown");
  }
  assert.throws(() => planCompletion({ ...incoming(), archived: 0 }), TypeError);
  const invalid = bound();
  invalid.parent.batch.tasks = ["a", "a"];
  assert.throws(() => planCompletion(invalid));
});
