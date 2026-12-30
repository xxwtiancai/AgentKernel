import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expected = {
  native: ["active", "paused", "active"],
  managed: ["active", "paused", "active"],
  issued: 0,
  callerMatches: true,
  submissions: ["applied", "duplicate", "conflict"],
  recovered: ["ready", "ready", "ready"],
  terminal: ["succeeded", "succeeded", "cancelled"],
  denied: ["native", "plugin", "other-account", "disabled", "inactive",
    "operator-activation", "restored-generation", "same-directory", "previous-installation"],
  subscriptionClosed: true,
  nativeWrites: 1,
  managedWrites: 1,
  stored: ["cancelled", "ready", "ready", "succeeded"],
};

function judge(row) {
  assert.deepEqual(row.observed, expected);
  assert.ok(Number.isFinite(row.elapsedMs) && row.elapsedMs > 0);
  assert.ok(row.maxRSSKiB > 0);
}

const input = process.argv[2];
if (!input) {
  const valid = { observed: expected, elapsedMs: 1, maxRSSKiB: 1 };
  judge(valid);
  const faults = [
    { native: [] }, { managed: ["active", "active", "active"] }, { issued: 1 },
    { callerMatches: false }, { submissions: ["applied", "applied", "conflict"] },
    { recovered: ["ready", "cancelled", "ready"] }, { terminal: ["succeeded", "succeeded", "succeeded"] },
    { subscriptionClosed: false }, { stored: [] }, { nativeWrites: 0 }, { managedWrites: 2 },
    ...expected.denied.map(key => ({ denied: expected.denied.filter(k => k !== key) })),
  ];
  for (const change of faults) {
    assert.throws(() => judge({ ...valid, observed: { ...expected, ...change } }), assert.AssertionError);
  }
  console.log(JSON.stringify({ rejected: faults.length, equivalent: true }));
} else {
  judge(JSON.parse(readFileSync(input, "utf8")));
  console.log(JSON.stringify({ checked: ["HP13", "HP14"], operation: "schedule.pause", realProvider: false }));
}
