import test from "node:test";
import assert from "node:assert/strict";
import { inspect } from "./judge.mjs";

// Synthetic observations exist only in these controls.
function observation() {
  const result = { order: "cart-17", cents: 875 };
  const before = { task: 3, parent: 1, child: 4, submission: 5, entry: 6,
    report: 11, other: 12, request: "bill-cart-17", value: result,
    queued: [{ id: 11, mode: "followUp", content: JSON.stringify(result) }, { id: 12, mode: "steer", content: "hold" }],
    blocker: "no_model", withdrawal: "aborted" };
  const after = { task: 3, parent: 1, child: 4, submission: 5, entry: 6, report: 11, other: 12, request: before.request,
    value: result, reportState: "unanswered", reason: "aborted", reportEntries: 0,
    pending: [12], childCount: 1, taskCount: 1, parentCount: 3, childEntries: 1, commit: 7 };
  return { before, after, replay: structuredClone(after), effects: [result],
    processes: [11, 22, 33], signal: "SIGKILL", exit: null, recoveredMs: 42 };
}

test("F18 a withdrawn parent notice leaves its original child receipt readable", () => {
  inspect(observation(), true);
  inspect({ ...observation(), signal: null, exit: 0 }, false);
});

test("F18 reject missing, replayed, misdirected or unverifiable observations", () => {
  for (const damage of [
    s => s.effects.pop(),
    s => s.effects.push(s.effects[0]),
    s => { s.before.queued[0].content = "{}"; },
    s => { s.before.report = s.before.other; },
    s => { s.before.blocker = "answered"; },
    s => { s.before.withdrawal = "already_placed"; },
    s => { s.after.reportState = "done"; },
    s => { s.after.reason = "run_failed"; },
    s => { s.after.reportEntries = 1; },
    s => { s.after.pending = []; },
    s => { s.after.value = { order: "cart-17", cents: 876 }; },
    s => { s.after.entry = 9; },
    s => { s.after.child = s.before.parent; },
    s => { s.after.submission = s.before.report; },
    s => { s.after.request = "other"; },
    s => { s.after.taskCount = 2; },
    s => { s.after.childEntries = 2; },
    s => { s.replay.commit++; },
    s => { s.processes[2] = s.processes[1]; },
    s => { s.signal = null; },
    s => { s.recoveredMs = 60_001; },
  ]) {
    const missing = observation();
    damage(missing);
    assert.throws(() => inspect(missing, true), assert.AssertionError);
  }
});
