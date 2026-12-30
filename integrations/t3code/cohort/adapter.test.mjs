import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { capture, selectCohort, switchCohort } from "./adapter.mjs";
import { attachController, checkClaim, currentClaim, install, transfer } from "./owner.mjs";

function caseFor() {
  const task = { id: "new", runId: "source", threadId: "thread", completionWake: "always" };
  const parentRun = { id: "source", threadId: "thread", delegatedCompletion: {
    disposition: "open", nextGeneration: 8,
    delivery: { generation: 7, messageId: "sent", taskIds: ["old"] },
  } };
  return {
    task, updatedTask: { ...task }, parentRun,
    parentProjection: { thread: { id: "thread", archivedAt: null, deletedAt: null }, messages: [], runs: [] },
    pending: ["a", "b"], applied: ["a", "b"],
  };
}

test("The host captures projected uncommitted records once and the SDK cannot modify host arrays", () => {
  const host = caseFor();
  const snapshot = capture(host, () => true);
  host.pending.pop();
  host.parentRun.delegatedCompletion.delivery.taskIds.push("late");
  assert.deepEqual(snapshot.pending, ["a", "b"]);
  assert.deepEqual(snapshot.parent.batch.tasks, ["old"]);
  assert.throws(() => { snapshot.parent.batch.tasks[0] = "changed"; }, TypeError);
  assert.throws(() => { snapshot.applied.length = 0; }, TypeError);
});

test("An incomplete command must remain diagnostic in shadow and fail before reservation under the kernel", () => {
  const host = caseFor();
  const queue = {};
  const db = new DatabaseSync(":memory:");
  install(db);
  attachController(queue, db, "thread");
  const seen = [];
  const ask = () => selectCohort(queue, host, () => true);
  host.applied.pop();
  assert.equal(ask(), undefined);
  switchCohort(queue, "thread", 0, "shadow", row => seen.push(row));
  const mirror = ask();
  assert.equal(mirror.decision, undefined);
  mirror.observe({});
  assert.deepEqual(seen[0].choice, { kind: "unknown", reason: "incomplete" });
  assert.equal(seen[0].agrees, false);
  switchCohort(queue, "thread", 1, "kernel");
  assert.throws(ask, { code: "incomplete" });
  host.applied.push("b");
  assert.deepEqual(ask().decision.tasks, ["old", "new"]);
  assert.throws(() => switchCohort(queue, "thread", 1, "native"), { code: "stale" });
  switchCohort(queue, "thread", 2, "native");
  assert.equal(ask(), undefined);
  db.close();
});

test("A materialized ticket cannot survive reattachment, a failed rollback or an ABA switch", () => {
  const db = new DatabaseSync(":memory:");
  install(db);
  const runtime = {};
  const task = caseFor();
  attachController(runtime, db, "thread");
  const first = switchCohort(runtime, "thread", 0, "kernel");
  const old = currentClaim(runtime, "thread", "delivery");
  const ticket = selectCohort(runtime, task, () => true);
  assert.equal(first, 1);
  assert.equal(ticket.decision.kind, "merge");
  const other = transfer(db, old, "native");
  assert.throws(() => checkClaim(runtime, old), { code: "stale" });
  assert.throws(() => ticket.observe({}), { code: "stale" });
  assert.throws(() => transfer(db, old, "kernel"), { code: "stale" });
  assert.throws(() => attachController({}, db, "thread"), { code: "stale" });
  const restored = {};
  attachController(restored, db, "thread", "delivery", other);
  switchCohort(restored, "thread", 2, "kernel");
  assert.throws(() => checkClaim(runtime, old), { code: "stale" });
  assert.equal(currentClaim(restored, "thread", "delivery").generation, 3);
  db.close();
});

test("Admission and delivery have different authority even for the same thread", () => {
  const db = new DatabaseSync(":memory:");
  install(db);
  const runtime = {};
  for (const role of ["delivery", "dispatch"]) attachController(runtime, db, "thread", role);
  switchCohort(runtime, "thread", 0, "kernel");
  const delivery = currentClaim(runtime, "thread", "delivery");
  const dispatch = currentClaim(runtime, "thread", "dispatch");
  switchCohort(runtime, "thread", 0, "shadow", undefined, "dispatch");
  checkClaim(runtime, delivery);
  assert.throws(() => checkClaim(runtime, dispatch), { code: "stale" });
  db.close();
});
