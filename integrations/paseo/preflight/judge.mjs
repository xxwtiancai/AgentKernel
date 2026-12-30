import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expected = {
  version: 2,
  journal: "memory",
  admission: ["inserted", "inserted", "duplicate", "conflict", "inserted"],
  held: ["M1", "M2", "M3"],
  promoted: ["M1", "M2"],
  claimed: ["M1"],
  secondClaim: [],
  withdrawal: "already_dispatching",
  nextSeq: 4,
  rows: [
    ["M1", 1, "dispatching", 0, "steer", "owner"],
    ["M2", 2, "queued", 0, "steer", "owner"],
    ["M3", 3, "queued", 1, null, "owner"],
  ],
};
const advice = [{ kind: "wait" }, { kind: "select", task: "M1" }];

function judge(record, baseline) {
  assert.deepEqual(record.facts, expected);
  assert.ok(Number.isSafeInteger(record.changes) && record.changes > 0);
  assert.match(record.rowDigest, /^[a-f0-9]{64}$/);
  if (baseline) {
    assert.equal(record.changes, baseline.changes);
    assert.equal(record.rowDigest, baseline.rowDigest);
    assert.deepEqual(record.advice, advice);
  } else {
    assert.deepEqual(record.advice, []);
  }
}

const native = { facts: expected, changes: 13, rowDigest: "0".repeat(64), advice: [] };
const valid = { ...native, advice };
judge(native);
judge(valid, native);
const faults = {
  lost: r => r.facts.rows.pop(),
  allocator: r => r.facts.nextSeq++,
  extraWrite: r => r.changes++,
  changedBody: r => { r.rowDigest = "1".repeat(64); },
  unauthorized: r => { r.facts.rows[1][5] = "other"; },
  repeatedClaim: r => r.facts.secondClaim.push("M1"),
  allRejected: r => { r.advice[1] = { kind: "wait" }; },
  premature: r => { r.advice[0] = r.advice[1]; },
};
for (const mutate of Object.values(faults)) {
  const bad = structuredClone(valid);
  mutate(bad);
  assert.throws(() => judge(bad, native), assert.AssertionError);
}
const [nativePath, shadowPath] = process.argv.slice(2);
if (nativePath) {
  const baseline = JSON.parse(readFileSync(nativePath, "utf8"));
  judge(baseline);
  if (shadowPath) judge(JSON.parse(readFileSync(shadowPath, "utf8")), baseline);
}
console.log(JSON.stringify({
  controls: Object.keys(faults),
  checked: shadowPath ? "PA03 native SQLite queue and passive selection" : nativePath ? "A0" : "F18",
  remaining: ["daemon", "permission discovery", "external delivery", "G6a"],
}));
