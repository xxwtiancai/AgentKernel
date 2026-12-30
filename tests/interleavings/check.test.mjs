import assert from "node:assert/strict";
import test from "node:test";
import { audit, checkStep, contract, schedule, minimize } from "./protocol.mjs";

test("C05 each fixed seed retains the specified ten-event mix in every block", () => {
  const signatures = new Set();
  for (const seed of contract.seeds) {
    const rows = schedule(seed);
    assert.deepEqual(schedule(seed), rows);
    assert.equal(rows.length, 100);
    signatures.add(rows.map(r => r.op).join(","));
    for (let round = 0; round < 10; round++) {
      const ops = rows.slice(round * 10, round * 10 + 10).map(row => row.op);
      const choice = ops.includes("stop") ? "stop" : "release";
      assert.deepEqual([...ops].sort(),
        ["submit", "depend", "ask", "park", "reply", "duplicate", "handoff", choice, "report", "tick"].sort());
      for (const [a, b] of [["ask", "reply"], ["ask", "park"], ["reply", "duplicate"],
        ["park", "tick"], ["submit", "tick"], ["reply", "tick"], ["handoff", "tick"],
        ["tick", "report"], choice === "stop" ? ["stop", "report"] : ["report", "release"]]) {
        assert.ok(ops.indexOf(a) < ops.indexOf(b));
      }
    }
  }
  assert.equal(signatures.size, 100);
});

const expected = ["start/x/W", "deliver/x/A/result"];
const observed = [
  { id: "dispatch", effect: "start/x/W" },
  { id: "notice", effect: "deliver/x/A/result" },
];
test("the observer recognizes the complete ordered receipt history", () => {
  audit(expected, observed);
  checkStep("applied", "applied", expected, [...expected].reverse(), 1, 2);
});
for (const [name, bad] of [
  ["missing effect", rows => rows.pop()],
  ["double write", rows => rows.push(rows[1])],
  ["swapped recipient", rows => { rows[1].effect = "deliver/x/B/result"; }],
  ["wrong order", rows => rows.reverse()],
  ["reused effect ID", rows => { rows[1].id = rows[0].id; }],
  ["no evidence", rows => { rows.length = 0; }],
  ["blank operation ID", rows => { rows[0].id = ""; }],
]) {
  test("rejects " + name, () => {
    const sample = structuredClone(observed);
    bad(sample);
    assert.throws(() => audit(expected, sample), assert.AssertionError);
  });
}
for (const [name, values] of [
  ["silently ignored input", ["applied", "duplicate", [], [], 0, 2]],
  ["all unknown", ["applied", "unknown", [], [], 0, 2]],
  ["stale input applied", ["stale", "applied", [], [], 0, 2]],
  ["extra dispatch", ["applied", "applied", [], ["start/x/W"], 1, 2]],
  ["missing planned delivery", ["applied", "applied", expected, [], 1, 2]],
  ["capacity overrun", ["applied", "applied", [], [], 3, 2]],
]) {
  test("rejects " + name, () => {
    assert.throws(() => checkStep(...values), assert.AssertionError);
  });
}
test("counterexample reduction keeps the triggering pair and removes unrelated events", async () => {
  const fails = async rows => rows.includes("stop") && rows.includes("late");
  const reduced = await minimize(["setup", "stop", "read", "late", "idle"], fails);
  assert.deepEqual(reduced, ["stop", "late"]);
});
