import assert from "node:assert/strict";
import test from "node:test";
import { expected } from "../p59/judge.mjs";
import { checkMailbox } from "./observe-pair.mjs";

function sample() {
  const stages = new Map();
  const summary = ["normal-1", "lost-1", "normal-2", "lost-2", "normal-3", "lost-3", "normal-4", "normal-5"]
    .map(name => {
      const crash = name.startsWith("lost-");
      stages.set(name, Object.fromEntries(Object.entries(expected(crash)).map(([stage, observed], index) => [
        stage, { pid: index + 2, elapsedMs: 1, observed: structuredClone(observed),
          status: stage === "interrupted" ? null : 0, signal: stage === "interrupted" ? "SIGKILL" : null },
      ])));
      return { name, elapsedMs: 30, interruptions: Number(crash), appends: 3, reads: 3, quarantine: 4 };
    });
  return { report: { case: "P59.C P59.R B6", scope: "independent file mailbox", native: null, summary }, stages };
}

test("F18 require all eight recorded trials, including three actual interruptions", () => {
  const { report, stages } = sample();
  assert.equal(checkMailbox(report, name => stages.get(name)).length, 8);
  for (const breakTrace of [
    ({ report }) => report.summary.pop(),
    ({ report }) => report.summary.reverse(),
    ({ report }) => { report.summary[3].elapsedMs = 0; },
    ({ report }) => { report.summary[2].quarantine--; },
    ({ report }) => { report.native = "upstream"; },
    ({ stages }) => { stages.get("lost-2").interrupted.signal = null; },
    ({ stages }) => { stages.get("normal-5").replied.observed.inbox.pop(); },
    ({ stages }) => { stages.get("normal-1").replay.elapsedMs = 99; },
  ]) {
    const candidate = sample();
    breakTrace(candidate);
    assert.throws(() => checkMailbox(candidate.report, name => candidate.stages.get(name)));
  }
});
