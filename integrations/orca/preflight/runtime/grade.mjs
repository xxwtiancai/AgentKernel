import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const expected = [
  ["create", "pending", 0, "wait"],
  ["preview", "pending", 0, "wait"],
  ["early", "pending", 0, "wait"],
  ["complete", "ready", 0, "ready"],
  ["dispatch", "dispatched", 1, null],
  ["repeat", "dispatched", 1, null],
  ["list", "dispatched", 1, null],
];

function grade(rows, shadow) {
  assert.equal(rows.length, expected.length);
  for (const [index, row] of rows.entries()) {
    const [op, status, count, advice] = expected[index];
    assert.equal(row.op, op);
    assert.equal(row.advice, shadow ? advice : null);
    assert.equal(row.error, ["early", "repeat"].includes(op) ? "task_not_startable" : null);
    assert.equal(row.task, status);
    assert.equal(row.dep, index < 3 ? "ready" : "completed");
    assert.equal(row.preview, op === "preview");
    assert.equal(row.listed, op === "list");
    assert.deepEqual(row.dispatch, count ? [["dispatched", "term_review"]] : []);
    assert.deepEqual(row.mail, [["status", 0, null]]);
    assert.equal(row.terminalCalls, 0);
    assert.equal(row.allocations, count + 1);
    assert.ok(Number.isSafeInteger(row.changes) && row.changes > 0);
    assert.ok(Number.isSafeInteger(row.crew) && row.crew >= 0);
    if (count) assert.ok(row.crew > 0);
    if (["preview", "early", "repeat"].includes(op)) {
      assert.equal(row.changes, rows[index - 1].changes);
    }
  }
}

function compare(native, shadow) {
  grade(native, false);
  grade(shadow, true);
  const facts = ({ advice, elapsedNs, ...row }) => row;
  assert.deepEqual(native.map(facts), shadow.map(facts));
}

const reference = expected.map(([op, task, count], index) => ({
  op, task, error: ["early", "repeat"].includes(op) ? "task_not_startable" : null,
  preview: op === "preview", listed: op === "list", dep: index < 3 ? "ready" : "completed",
  dispatch: count ? [["dispatched", "term_review"]] : [],
  mail: [["status", 0, null]], terminalCalls: 0, allocations: count + 1,
  changes: 1 + Number(index > 2) + count, crew: 1, advice: null,
}));
const equivalent = reference.map((row, i) => ({ ...row, advice: expected[i][3] }));
compare(reference, equivalent);
const faults = [
  rows => rows.splice(1, 1),
  rows => { rows[2].task = "ready"; },
  rows => { rows[0].mail[0][1] = 1; },
  rows => { rows[1].allocations++; },
  rows => { rows[4].terminalCalls++; },
  rows => { rows[4].dispatch.length = 0; },
  rows => { rows[5].dispatch.push(["dispatched", "term_review"]); },
  rows => { rows[5].changes++; },
  rows => { rows[3].advice = "wait"; },
  rows => { rows[4].crew++; },
  rows => { rows[6].listed = false; },
];
for (const corrupt of faults) {
  const broken = structuredClone(equivalent);
  corrupt(broken);
  assert.throws(() => compare(reference, broken), assert.AssertionError);
}

const [native, shadow] = process.argv.slice(2).map(file => JSON.parse(readFileSync(file, "utf8")));
if (native) grade(native, false);
if (shadow) compare(native, shadow);
console.log(JSON.stringify({ rejected: faults.length, native: !!native, shadow: !!shadow }));
