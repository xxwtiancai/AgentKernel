import assert from "node:assert/strict";

export function inspect(run, interrupted) {
  const { original, upgraded, restored, receipts, effects, invoice, interruptions } = run;
  assert.deepEqual([original.generation, upgraded.generation, restored.generation], [1, 2, 3]);
  assert.ok(original.revision < upgraded.revision && upgraded.revision < restored.revision);
  assert.deepEqual(original.tasks, [["9007199254740993", "owner", "waiting"]]);
  assert.deepEqual(original.waits, [{ kind: "question", id: "币种" }]);
  assert.deepEqual(upgraded.tasks, original.tasks);
  assert.deepEqual(upgraded.waits, original.waits);
  assert.deepEqual(original.pending, [[effects[1].id, "ready", "deliver"]]);
  assert.deepEqual(upgraded.pending, original.pending);
  assert.deepEqual(restored.pending, [[effects[2].id, "ready", "resume"]]);
  assert.deepEqual(run.resumeBeforeRollback, restored.pending);
  assert.deepEqual(receipts.map(r => r.kind), ["start", "deliver", "resume", "deliver"]);
  assert.deepEqual(receipts.map(r => r.target), ["worker", "owner", "worker", "owner"]);
  assert.deepEqual(receipts.map(r => r.generation), [1, 2, 3, 3]);
  assert.deepEqual(effects.map(({ id, kind, target, generation }) => ({ id, kind, target, generation })), receipts);
  assert.equal(new Set(effects.map(e => e.id)).size, 4);
  assert.equal(new Set(effects.map(e => e.pid)).size, 4);
  assert.deepEqual(effects.map(e => e.body), ["3 × 19", "Which currency?", "EUR", "EUR 57"]);
  assert.equal(invoice, "EUR 57\n");
  assert.equal(run.final.result, "EUR 57");
  assert.equal(run.final.status, "succeeded");
  assert.equal(run.final.pending, 0);
  assert.deepEqual(run.final.mail, [["question", "accepted"], ["answer", "accepted"], ["result", "accepted"]]);
  assert.deepEqual(run.reopened, run.final);
  assert.deepEqual(interruptions.map(e => e.kind), interrupted ? ["upgrade", "rollback"] : []);
  for (const marker of interruptions) {
    assert.equal(marker.signal, "SIGKILL");
    assert.ok(marker.pid > 0);
    assert.equal(marker.after, marker.before + 1);
    assert.equal(marker.reopened, marker.before);
  }
}
