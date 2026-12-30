import assert from "node:assert/strict";

export const cases = ["normal", "lost", "reject", "normal", "lost", "reject", "normal", "lost", "reject", "normal", "normal"];

export function inspect(mode, trial) {
  assert.ok(["normal", "lost", "reject"].includes(mode));
  const { queued, attempts, effects, restored, completed, reopened, fault, elapsedMs } = trial;
  assert.ok(Number.isFinite(elapsedMs) && elapsedMs > 0 && elapsedMs <= 60000);
  assert.deepEqual(queued.ids, [1, 1, 2]);
  assert.deepEqual(queued.pending, [["ui"], ["ui"]]);
  assert.deepEqual(queued.recipients, [["frontend"], ["frontend"], ["frontend"]]);
  assert.ok(queued.unauthorized && queued.pool && queued.pid > 0);
  assert.deepEqual(attempts.map(row => row.item), mode === "normal" ? ["A", "B"] : ["A", "A", "B"]);
  const parent = attempts[0];
  const last = attempts.at(-1);
  assert.deepEqual(attempts.map(row => row.pending),
    mode === "normal" ? [[["ui"], ["ui"]], [[], ["ui"]]] : [[["ui"], ["ui"]], [["ui"], ["ui"]], [[], ["ui"]]]);
  assert.equal(parent.sender, queued.pid);
  assert.equal(last.sender, completed.pid);
  assert.deepEqual(attempts.map(row => row.outcome),
    mode === "normal" ? ["applied", "applied"] :
      mode === "lost" ? ["applied", "duplicate", "applied"] : ["rejected", "applied", "applied"]);
  assert.ok(attempts.every(row => row.pool === queued.pool && row.session === "session_ui" &&
    typeof row.wire === "string" && row.wire && row.receiver > 0 && row.receiver !== row.sender &&
    row.amount === (row.item === "A" ? 31 : 44)));
  assert.equal(new Set(attempts.map(row => row.receiver)).size, attempts.length);
  assert.equal(new Set(attempts.map(row => row.wire)).size, 2);
  assert.notEqual(last.wire, parent.wire);
  assert.equal(attempts.at(-2).wire, parent.wire);
  assert.equal(attempts.at(-2).sender, last.sender);
  assert.deepEqual(effects, [parent, last].map(({ item, amount, wire, session, pool }) =>
    ({ item, amount, wire, session, pool })));
  assert.equal(trial.total, 75);
  if (mode === "lost") {
    assert.deepEqual(fault, { after: 1, signal: "SIGKILL", sender: queued.pid, wire: parent.wire });
    assert.notEqual(restored.pid, queued.pid);
    assert.equal(completed.pid, restored.pid);
    assert.equal(restored.pool, queued.pool);
    assert.deepEqual(restored.pending, queued.pending);
  } else {
    assert.equal(completed.pid, queued.pid);
    assert.equal(restored, null);
    assert.equal(fault, null);
  }
  for (const result of [completed, reopened]) {
    assert.equal(result.pool, queued.pool);
    assert.deepEqual(result.pending, [[], []]);
    assert.deepEqual(result.pages, [
      { ids: [1], texts: ["Book A for 31 cents"], after: 1, more: true },
      { ids: [2], texts: ["Book B for 44 cents"], after: 2, more: false },
    ]);
  }
  assert.ok(reopened.pid > 0 && reopened.pid !== queued.pid && reopened.pid !== completed.pid);
  return { mode, attempts: attempts.length, applied: effects.length, elapsedMs };
}
