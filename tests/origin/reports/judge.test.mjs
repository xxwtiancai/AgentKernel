import assert from "node:assert/strict";
import test from "node:test";
import { judge, expected } from "./judge.mjs";

test("F18 accepts complete report observations", () => judge(structuredClone(expected)));
for (const [name, mutate] of Object.entries({
  "lost order": r => { delete r.reportFirst; },
  "missing observation": r => r.stopped.pop(),
  "unknown admission": r => { r.stopped.at(-1).admission = null; },
  "foreign source": r => { r.handoffFirst[1].outcome = "applied"; },
  "artifact accepted": r => { r.handoffFirst[2].outcome = "applied"; },
  "early unlock": r => { r.handoffFirst[5].status[2] = "ready"; },
  "wrong successor": r => { r.handoffFirst.at(-1).results[1] = "A>lead:alpha"; },
  "extra action": r => { r.reportFirst.at(-1).transitions++; },
  "lost late evidence": r => { r.stopped.at(-1).history = 0; },
  "duplicate history write": r => { r.stopped.at(-1).writes++; },
  "premature release": r => { r.stopped.at(-1).grants--; },
  "preview writes": r => { r.reportFirst[5].previewWrites++; },
  "divergent preview": r => { r.reportFirst[5].preview = "stale"; },
  "all rejected": r => r.handoffFirst.forEach(o => { o.outcome = "rejected"; }),
})) {
  test("F18 rejects " + name, () => {
    const rows = structuredClone(expected);
    mutate(rows);
    assert.throws(() => judge(rows), assert.AssertionError);
  });
}
