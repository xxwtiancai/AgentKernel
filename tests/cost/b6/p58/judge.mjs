import assert from "node:assert/strict";

export function inspect(record, interrupted) {
  const { before, after, replay, effects, processes, signal, exit, recoveredMs } = record;
  assert.deepEqual([exit, signal], interrupted ? [null, "SIGKILL"] : [0, null]);
  assert.equal(processes.length, 3);
  assert.ok(processes.every(pid => Number.isSafeInteger(pid) && pid > 0));
  assert.equal(new Set(processes).size, 3);
  assert.ok(Number.isFinite(recoveredMs) && recoveredMs >= 0 && recoveredMs <= 60_000);
  const expected = { order: "cart-17", cents: 875 };
  assert.deepEqual(effects, [expected]);
  assert.deepEqual(before.value, expected);
  assert.equal(before.request, "bill-cart-17");
  const fields = ["parent", "child", "task", "submission", "entry", "report", "other"];
  for (const field of fields) {
    assert.ok(Number.isSafeInteger(before[field]) && before[field] > 0);
    assert.equal(after[field], before[field]);
  }
  assert.equal(new Set(fields.map(key => before[key])).size, fields.length);
  assert.equal(before.blocker, "no_model");
  assert.equal(before.withdrawal, "aborted");
  assert.deepEqual(before.queued.map(item => item.id).sort((a, b) => a - b),
    [before.report, before.other].sort((a, b) => a - b));
  const input = before.queued.find(item => item.id === before.report);
  assert.equal(input.mode, "followUp");
  assert.deepEqual(JSON.parse(input.content), expected);
  const other = before.queued.find(item => item.id === before.other);
  assert.deepEqual([other.mode, other.content], ["steer", "hold"]);
  assert.deepEqual(after.value, expected);
  assert.equal(after.request, before.request);
  assert.ok(Number.isSafeInteger(after.commit) && after.commit > 0);
  assert.deepEqual([after.reportState, after.reason, after.reportEntries], ["unanswered", "aborted", 0]);
  assert.deepEqual(after.pending, [before.other]);
  assert.deepEqual([after.childCount, after.childEntries, after.taskCount, after.parentCount], [1, 1, 1, 3]);
  assert.deepEqual(replay, after);
}
