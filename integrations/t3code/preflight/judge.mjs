import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function check(row) {
  assert.equal(row.task, "completed");
  assert.equal(row.delivery, "claimed");
  assert.equal(row.input, "completed");
  assert.equal(row.allocations, 1);
  assert.equal(row.plans, 1);
  assert.equal(row.reserved, true);
  assert.equal(row.offer, true);
  assert.ok(Number.isSafeInteger(row.offers) && row.offers >= 0);
  for (const key of ["changes", "messages", "runs", "outbox", "attempts"]) {
    assert.ok(Number.isSafeInteger(row.before[key]));
    assert.ok(Number.isSafeInteger(row.after[key]));
  }
  assert.ok(row.after.changes > row.before.changes);
}

function compare(native, shadow) {
  check(native);
  check(shadow);
  const { advice, ...observed } = shadow;
  assert.equal(advice, "ready");
  assert.deepEqual(observed, native);
}

const paths = process.argv.slice(2);
if (paths.length === 0) {
  const counts = { changes: 2, messages: 1, runs: 1, outbox: 1, attempts: 0 };
  const native = {
    before: counts, after: { ...counts, changes: 4 }, task: "completed", delivery: "claimed",
    input: "completed", plans: 1, allocations: 1, reserved: true, offer: true, offers: 1,
  };
  const control = { ...native, advice: "ready" };
  compare(native, control);
  const faults = [
    { plans: 0 }, { allocations: 2 }, { offer: false }, { offers: 2 }, { reserved: false },
    { task: "failed" }, { advice: "wait" }, { delivery: "acknowledged" }, { after: {} },
    ...Object.keys(counts).map(key => ({ after: { ...control.after, [key]: control.after[key] + 1 } })),
  ];
  for (const fault of faults) {
    assert.throws(() => compare(native, { ...control, ...fault }), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: faults.length, equivalent: true }));
} else {
  const [native, shadow] = paths.map(file => JSON.parse(readFileSync(file, "utf8")));
  if (paths.length === 1) check(native);
  else compare(native, shadow);
  console.log(JSON.stringify({ host: "t3code", path: "delegated_task.wake-policy",
    evidence: "native orchestration and in-memory SQLite", shadow: !!shadow, sameObservedEffects: !!shadow }));
}
