import assert from "node:assert/strict";
import { inspect } from "../p59/judge.mjs";

const trials = ["normal-1", "lost-1", "normal-2", "lost-2", "normal-3", "lost-3", "normal-4", "normal-5"];

export function checkMailbox(report, read) {
  assert.equal(report.case, "P59.C P59.R B6");
  assert.equal(report.scope, "independent file mailbox");
  assert.equal(report.native, null);
  assert.deepEqual(report.summary.map(trial => trial.name), trials);
  for (const { name, elapsedMs, ...counts } of report.summary) {
    const stages = read(name);
    assert.deepEqual(counts, inspect(stages, name.startsWith("lost-")));
    assert.ok(Number.isFinite(elapsedMs) && elapsedMs > 0 && elapsedMs < 60000);
    const durations = Object.values(stages).map(stage => stage.elapsedMs);
    assert.ok(durations.every(ms => Number.isFinite(ms) && ms > 0));
    assert.ok(durations.reduce((total, ms) => total + ms, 0) <= elapsedMs);
  }
  return report.summary;
}
