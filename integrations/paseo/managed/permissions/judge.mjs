import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expected = {
  visible: ["child", "grandchild"],
  disabled: true, nativeRefusals: ["lead", "peer", "foreign"],
  preapprovals: ["allow", "deny", "deny", "deny"],
  denied: ["self", "peer", "foreign", "human", "service", "schedule", "reader", "disabled",
    "revoked-caller", "terminal", "revoked", "workspace", "stale", "swapped", "changed"],
  resolutions: [["child", "allow"], ["human", "deny"]],
  stillPending: ["grandchild", "peer", "foreign", "lead"],
};

function judge(actual) {
  assert.deepEqual(actual, expected);
}
if (process.argv[2]) {
  judge(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log(JSON.stringify({ stored: 2, accepted: true }));
} else {
  judge(structuredClone(expected));
  const faults = [
    x => x.visible.push("peer"), x => x.visible.pop(), x => { x.disabled = false; },
    x => x.nativeRefusals.pop(), x => { x.preapprovals[1] = "allow"; },
    x => x.resolutions.push(["child", "allow"]), x => x.resolutions.pop(),
    x => { x.resolutions[1][1] = "allow"; }, x => x.stillPending.pop(),
    ...expected.denied.map((_, index) => x => x.denied.splice(index, 1)),
  ];
  for (const damage of faults) {
    const bad = structuredClone(expected);
    damage(bad);
    assert.throws(() => judge(bad), assert.AssertionError);
  }
  console.log(JSON.stringify({ equivalent: true, rejected: faults.length }));
}
