import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const normal = Array.from({ length: 51 }, (_, i) => "ordinary-" + (i + 1));
const important = ["request", "urgent"];
const initial = [...normal, ...important];
const defaultBatch = [...normal.slice(0, 48), ...important];
const tail = normal.slice(48);

function grade(row, mode) {
  const fifo = mode === "fifo";
  const first = fifo ? normal.slice(0, 50) : defaultBatch;
  const second = fifo ? initial.slice(50) : tail;
  assert.deepEqual(row.initial, initial);
  assert.deepEqual(row.receipts, [first, second]);
  assert.deepEqual(row.read, initial);
  assert.deepEqual(row.pending, ["other run"]);
  assert.deepEqual(row.notifications, ["switch", "late"]);
  assert.deepEqual(row.restored, ["urgent after disable", "ordinary after disable"]);
  assert.deepEqual(row.ownership, ["outstanding", "acknowledged", "fenced", "acknowledged"]);
  assert.deepEqual(row.rejected, ["consumer_fenced", "consumer_fenced"]);
  assert.equal(row.oldStopped, true);
  assert.equal(row.replayed, true);
  assert.equal(row.duplicate, true);
  assert.deepEqual(row.dispatch, [["ready", "term_worker"]]);
  assert.equal(row.terminalCalls, 0);
  assert.equal(row.rolledBack, true);
  assert.equal(row.generation, 2);
  if (mode === "native" || mode === "off") assert.deepEqual(row.calls, []);
  if (mode === "shadow") {
    assert.deepEqual(row.calls.slice(0, 2), [["incomplete", 50], ["selected", 3]]);
  }
  if (mode === "managed" || fifo) assert.deepEqual(row.calls.slice(0, 2), [["selected", 53], ["selected", 3]]);
  assert.ok(row.calls.every(([kind]) => kind === "incomplete" || kind === "selected"));
}

const [mode, file, original] = process.argv.slice(2);
if (!mode) {
  const good = {
    initial, receipts: [defaultBatch, tail], read: initial, pending: ["other run"],
    notifications: ["switch", "late"], ownership: ["outstanding", "acknowledged", "fenced", "acknowledged"],
    rejected: ["consumer_fenced", "consumer_fenced"], oldStopped: true, replayed: true,
    duplicate: true, terminalCalls: 0, generation: 2, dispatch: [["ready", "term_worker"]],
    rolledBack: true, calls: [["selected", 53], ["selected", 3]],
    restored: ["urgent after disable", "ordinary after disable"],
  };
  grade(good, "managed");
  const failures = [
    { receipts: [normal.slice(0, 50), tail] }, { receipts: [defaultBatch, tail.slice(1)] },
    { calls: [] }, { rejected: ["consumer_fenced"] }, { generation: 1 }, { terminalCalls: 1 },
    { notifications: ["switch", "late", "late"] }, { duplicate: false }, { oldStopped: false },
    { replayed: false }, { rolledBack: false }, { pending: [] }, { dispatch: [] }, { restored: [] },
    { ownership: ["outstanding", "acknowledged", "acknowledged", "acknowledged"] },
  ];
  for (const bad of failures) assert.throws(() => grade({ ...good, ...bad }, "managed"), assert.AssertionError);
  console.log(JSON.stringify({ rejected: failures.length }));
} else {
  const read = name => JSON.parse(readFileSync(name, "utf8"));
  const rows = read(file);
  assert.equal(rows.length, 3);
  const native = original && read(original);
  for (const [index, row] of rows.entries()) {
    grade(row, mode);
    if (native) {
      const expected = native[index];
      assert.deepEqual(row.dispatch, expected.dispatch);
      assert.deepEqual(row.notifications, expected.notifications);
      assert.deepEqual(row.host, expected.host);
      if (mode === "off" || mode === "shadow") {
        assert.deepEqual(row.reads, expected.reads);
      }
      if (mode !== "fifo") assert.deepEqual(row.receipts, expected.receipts);
    }
  }
  console.log(JSON.stringify({ mode, repeats: rows.length, firstPriority: rows[0].receipts[0].at(-1) }));
}
