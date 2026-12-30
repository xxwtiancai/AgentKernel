import assert from "node:assert/strict";
import test from "node:test";
import { capture, selectCohort, switchCohort } from "./adapter.mjs";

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
});
