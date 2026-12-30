import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const outcomes = ["apply", "apply", "duplicate", "duplicate", "conflict", "stale", "unknown",
  "apply", "stale", "stale", "apply", "denied"];

function check(row, managed) {
  assert.equal(row.rolledBack, true);
  assert.equal(row.foreign, "sender_not_assignee");
  assert.equal(row.mismatch, "task_dispatch_mismatch");
  assert.deepEqual(row.applied, ["completed", "completed", "completed"]);
  assert.equal(row.conflict, managed ? "inactive_dispatch" : "completed");
  assert.equal(row.wrongVersion, managed ? "stale_dispatch" : "completed");
  assert.equal(row.missing, managed ? "operation_unknown" : "completed");
  assert.equal(row.superseded, managed ? "stale_dispatch" : "inactive_dispatch");
  assert.equal(row.history, "failed");
  assert.equal(row.revoked, managed ? "consumer_fenced" : "completed");
  assert.deepEqual(row.decisions.map(d => d.decision), managed ? outcomes : []);
  assert.equal(row.starts, 6);
  assert.equal(row.result, "first");
  assert.equal(row.retry, "second");
  assert.equal(row.priorAccepted, 1);
  assert.equal(row.committed, managed ? 3 : 6);
  assert.equal(row.dispatches.length, row.starts);
  assert.equal(row.observations.length, row.committed);
  assert.equal(new Set(row.observations.map(fact => fact.dispatch_id)).size, row.committed);
  const state = Object.fromEntries(row.tasks.map(t => [t.id, t.status]));
  assert.deepEqual(state, { one: "completed", retried: "completed",
    wrong: managed ? "dispatched" : "completed", unknown: managed ? "dispatched" : "completed",
    revoked: managed ? "dispatched" : "completed" });
  if (managed) {
    const [rollback, accepted, replay, other, conflict, stale, unknown, failed, late, old, fresh, denied] = row.decisions;
    assert.equal(row.crossed, "stale");
    assert.equal(denied.authorized, false);
    assert.deepEqual(accepted.binding, rollback.binding);
    assert.deepEqual(replay.prior, accepted.binding);
    assert.deepEqual(other.prior, accepted.binding);
    assert.deepEqual(conflict.binding, conflict.prior);
    assert.notEqual(stale.binding.version, stale.current.version);
    assert.equal(unknown.current, null);
    assert.equal(late.binding.attempt, failed.binding.attempt);
    assert.equal(old.binding.attempt, failed.binding.attempt);
    assert.notEqual(failed.binding.attempt, fresh.binding.attempt);
    assert.notEqual(failed.binding.grant, fresh.binding.grant);
    assert.deepEqual(late.current, fresh.binding);
    assert.equal(row.dispatches.find(d => d.id === fresh.binding.attempt).retry_of_dispatch_id, failed.binding.attempt);
    for (const { binding, current } of row.decisions) {
      const dispatch = row.dispatches.find(d => d.id === binding.attempt);
      assert.ok(dispatch);
      assert.deepEqual([binding.scope, binding.operation, binding.grant, binding.instance, binding.generation],
        [dispatch.run_id, dispatch.task_id, dispatch.resource, dispatch.process_incarnation, dispatch.consumer_generation]);
      if (current) {
        const selected = row.dispatches.find(d => d.id === current.attempt);
        assert.equal(current.version, JSON.parse(selected.start_options).artifactSHA256);
      }
    }
    for (const fact of row.observations) {
      const input = row.inputs.find(entry => "worker_report:" + entry.message === fact.id);
      assert.ok(input);
      assert.equal(JSON.parse(input.binding).attempt, fact.dispatch_id);
    }
    assert.equal(row.decisions.every(d => d.transaction && d.frozen), true);
    assert.ok(row.decisions.every(d => /^ctx_[a-f0-9]{12}$/.test(d.binding.attempt) &&
      /^wtr_[a-f0-9]{12}$/.test(d.binding.grant) && /^[a-f0-9]{64}$/.test(d.binding.version)));
  }
}

const [mode, path] = process.argv.slice(2);
const row = JSON.parse(readFileSync(path, "utf8"));
if (mode === "managed") {
  const broken = [
    r => { r.starts++; }, r => { r.rolledBack = false; }, r => { r.result = "replaced"; },
    r => { r.foreign = "completed"; }, r => { r.conflict = "completed"; },
    r => { r.decisions[1].transaction = false; }, r => { r.decisions[2].prior = null; },
    r => { r.decisions[8].current = r.decisions[8].binding; }, r => { r.decisions[3].decision = "apply"; },
    r => { r.decisions[5].binding.version = r.decisions[5].current.version; },
    r => { r.priorAccepted = 2; }, r => { r.revoked = "completed"; },
    r => { r.dispatches.shift(); }, r => { r.observations[0].dispatch_id = "other"; },
  ];
  for (const mutate of broken) {
    const copy = structuredClone(row);
    mutate(copy);
    assert.throws(() => check(copy, true), assert.AssertionError);
  }
  check(row, true);
  console.log(JSON.stringify({ mode, rejected: broken.length, starts: row.starts, verdicts: outcomes }));
} else {
  check(row, false);
  console.log(JSON.stringify({ mode, starts: row.starts, committed: row.committed }));
}
