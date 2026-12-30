import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = name => JSON.parse(readFileSync(process.env.OUT + "/" + name + ".json", "utf8"));
const first = ["blocked", "blocked", "blocked", "blocked", "pending"];
const last = ["blocked", "blocked", "blocked", "blocked", "blocked"];
const expected = [first, last].map(prefix => [...prefix, "ready", "ready", "ready", "ready", "dispatched"]);
const a = read("native");
const events = ["open", "progress", "refused", "tests", "answer", "code", "replay", "replay", "conflict", "claim"];
const reverse = events.with(4, "code").with(5, "answer");

function grade(traces, shadow) {
  assert.equal(traces.length, 2);
  for (const [i, rows] of traces.entries()) {
    assert.deepEqual(rows.map(row => row.event), i ? reverse : events);
    assert.deepEqual(rows.map(row => row.state.review), expected[i]);
    for (const [n, row] of rows.entries()) {
      const answered = n >= (i ? 5 : 4);
      assert.equal(row.state.resolution, answered ? "yes" : null);
      assert.equal(row.state.gate, answered ? "resolved" : "pending");
      assert.equal(row.state.code, n >= (i ? 4 : 5) ? "completed" : "ready");
      assert.equal(row.state.tests, n >= 3 ? "completed" : "ready");
      assert.equal(row.error, n === 2 ? "task_not_startable" : n === 8 ? "answer_conflict" : null);
      assert.deepEqual(row.state.mail, n ? [{ type: "status", read: 0, delivered_at: null }] : []);
      assert.deepEqual(row.state.dispatches, n === 9 ? [{ status: "dispatched", task_id: "review" }] : []);
      assert.equal(row.state.externalCalls, 0);
      if (shadow && n !== 9) assert.equal(row.advice, n < 5 ? "wait" : "ready");
      else assert.equal(row.advice, null);
    }
    assert.ok(rows[1].state.ids > rows[0].state.ids);
    assert.ok(rows[9].state.ids > rows[8].state.ids);
    assert.ok(rows[9].state.changes > rows[0].state.changes);
    assert.ok(rows[9].state.crew.length > 0);
  }
}

function compare(traces) {
  grade(traces, true);
  for (const [i, rows] of traces.entries()) {
    assert.deepEqual(rows.map(row => row.state), a[i].map(row => row.state));
  }
}

grade(a, false);
if (process.argv[2] === "native") {
  const control = structuredClone(a);
  for (const rows of control) rows.forEach((row, n) => {
    row.advice = n === 9 ? null : n < 5 ? "wait" : "ready";
  });
  compare(control);
  for (const corrupt of [
    t => t.pop(),
    t => { t[0][1].state.mail[0].read = 1; },
    t => { t[1][5].state.ids++; },
    t => { t[0][6].state.externalCalls++; },
    t => { t[0][4].advice = "ready"; },
    t => { t[1][7].state.changes++; },
    t => { t[0][8].state.resolution = "no"; },
    t => { for (const rows of t) for (const row of rows) if (row.advice) row.advice = "wait"; },
  ]) {
    const altered = structuredClone(control);
    corrupt(altered);
    assert.throws(() => compare(altered), assert.AssertionError);
  }
  console.log("F18 positive and eight negative controls passed. Native trace accepted.");
} else {
  compare(read("shadow"));
  console.log("OR01/OR02 readiness matches native rows. OR04 stored one dispatch per trace.");
}
