import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function verify(row, shadow) {
  assert.deepEqual(row.files, [["bytes", "bytes"], ["bytes", null]]);
  assert.deepEqual(row.request, ["shared", "dropped"]);
  assert.deepEqual(row.referenced, [true, false]);
  assert.deepEqual(row.removals, ["dropped"]);
  assert.deepEqual(row.calls, ["attachment.cleanup"]);
  assert.deepEqual(row.claims, ["attachment.cleanup"]);
  assert.deepEqual(row.advice, shadow ? ["wait", "ready"] : []);
  assert.deepEqual(row.statuses, [["pending", 0], ["succeeded", 1]]);
  assert.ok(Number.isSafeInteger(row.allocations) && row.allocations > 0);
  assert.equal(row.drained, 1);
  assert.equal(row.again, 0);
  for (const key of ["writes", "messages", "runs", "outbox", "attempts"]) {
    assert.ok(Number.isSafeInteger(row.before[key]));
    assert.ok(Number.isSafeInteger(row.after[key]));
  }
  assert.equal(row.after.messages, row.before.messages);
  assert.equal(row.after.runs, row.before.runs);
  assert.equal(row.after.outbox, row.before.outbox + 1);
  assert.equal(row.after.attempts, row.before.attempts + 1);
  assert.ok(row.after.writes > row.before.writes);
}

function compare(native, shadow) {
  verify(native, false);
  verify(shadow, true);
  const { advice, ...effects } = shadow;
  assert.deepEqual(effects, (({ advice, ...observed }) => observed)(native));
}

const paths = process.argv.slice(2);
if (!paths.length) {
  const before = { writes: 12, messages: 2, runs: 2, outbox: 0, attempts: 0 };
  const native = {
    before, after: { ...before, writes: 18, outbox: 1, attempts: 1 },
    files: [["bytes", "bytes"], ["bytes", null]], claims: ["attachment.cleanup"],
    calls: ["attachment.cleanup"], removals: ["dropped"], request: ["shared", "dropped"],
    referenced: [true, false], advice: [], statuses: [["pending", 0], ["succeeded", 1]],
    allocations: 1, drained: 1, again: 0,
  };
  const correct = { ...native, advice: ["wait", "ready"] };
  compare(native, correct);
  const faults = [
    { calls: [] }, { claims: [] }, { calls: [...native.calls, ...native.calls] },
    { removals: ["shared"] }, { removals: ["dropped", "dropped"] },
    { files: [["bytes", "bytes"], [null, null]] }, { files: [["bytes", "bytes"], ["bytes", "bytes"]] },
    { statuses: [["pending", 0], ["succeeded", 2]] }, { advice: ["ready", "ready"] },
    { advice: ["wait", "wait"] }, { allocations: 2 }, { again: 1 },
    ...Object.keys(before).map(k => ({ after: { ...native.after, [k]: native.after[k] + 1 } })),
  ];
  for (const fault of faults) {
    assert.throws(() => compare(native, { ...correct, ...fault }), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: faults.length, valid: true }));
} else {
  const [native, shadow] = paths.map(path => JSON.parse(readFileSync(path, "utf8")));
  if (paths.length === 1) verify(native, false);
  else compare(native, shadow);
  console.log(JSON.stringify({ command: "queued-run.edit", effect: "attachment.cleanup",
    comparison: paths.length === 2, executions: native.calls.length, removals: native.removals }));
}
