import assert from "node:assert/strict";
import test from "node:test";
import { cases, judge } from "./cases.mjs";

function control() {
  return structuredClone(cases.map(({ name, expected }) => ({ name, observations: expected })));
}

test("F18 accepts a complete independent trace", () => judge(control()));
for (const [name, corrupt] of Object.entries({
  "missing order": rows => rows.pop(),
  "duplicate order": rows => rows.push(rows[0]),
  "missing observation": rows => rows[0].observations.splice(1, 1),
  "premature readiness": rows => { rows[1].observations[2].ready = true; },
  "duplicate advance": rows => { rows[0].observations[4].advances++; },
  "accepted conflict": rows => { rows[0].observations[6].outcome = "applied"; },
  "overwritten answer": rows => { rows[0].observations[6].answer = "review v2"; },
  "swapped answers": rows => { rows[0].observations[2] = rows[1].observations[2]; },
  "all refused": rows => rows.forEach(row => row.observations.forEach(o => { o.outcome = "conflict"; })),
  "all unknown": rows => rows.forEach(row => row.observations.forEach(o => { o.outcome = "unknown"; })),
})) {
  test("F18 rejects " + name, () => {
    const rows = control();
    corrupt(rows);
    assert.throws(() => judge(rows), assert.AssertionError);
  });
}
