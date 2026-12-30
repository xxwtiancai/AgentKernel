import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const kinds = ["reserve", "merge", "merge", "suppress", "delay"];
const modes = ["native", "shadow", "kernel", "disabled"];
function check(row, mode) {
  const { planner, staged, observed, effects, before, after } = row;
  assert.equal(row.mode, mode);
  assert.equal(row.allocations, 1);
  assert.equal(row.offers, 1);
  assert.equal(row.receives, 1);
  assert.deepEqual(effects, ["queue_after_active"]);
  assert.deepEqual(row.first, [0, 1]);
  assert.deepEqual(row.final, [0, 1, 2]);
  assert.deepEqual(row.finished, Array(5).fill("completed"));
  assert.deepEqual(row.states, ["claimed", "claimed", "claimed", "unobserved", "pending"]);
  assert.equal(staged.length, 5);
  assert.ok(staged[1].includes("run.updated") && staged[1].includes("subagent.updated"));
  assert.ok(staged.every((rows, i) => i === 1 || rows.length === 0));
  assert.deepEqual(planner, Array(5).fill(mode === "kernel" ? "kernel" : "native"));
  if (mode === "shadow" || mode === "kernel") {
    assert.deepEqual(observed, kinds.map((kind, i) => ({
      kind, mode, agrees: true, frozen: true, applied: staged[i].length, pending: staged[i].length,
    })));
  } else assert.deepEqual(observed, []);
  for (const key of ["messages", "runs", "changes", "attempts", "outbox"]) {
    assert.ok(Number.isSafeInteger(before[key]) && before[key] >= 0);
    assert.ok(Number.isSafeInteger(after[key]) && after[key] >= 0);
  }
  assert.equal(after.messages, before.messages + 1);
  assert.equal(after.runs, before.runs + 1);
  assert.equal(after.attempts, before.attempts);
  assert.ok(after.changes > before.changes);
  const { planner: owners, observed: comparisons, mode: lane, ...effectsOnly } = row;
  return effectsOnly;
}

function refusal(row) {
  assert.equal(row.mode, "incomplete");
  assert.equal(row.refused, true);
  assert.ok(row.staged[1].includes("run.updated"));
  assert.deepEqual(row.planner, ["kernel"]);
  assert.deepEqual(row.effects, []);
  assert.equal(row.offers, 0);
  assert.equal(row.receives, 0);
  for (const key of ["messages", "runs", "outbox", "attempts"]) assert.equal(row.after[key], row.before[key]);
}

const folder = process.argv[2];
if (!folder) {
  const staged = [[], ["run.updated", "subagent.updated"], [], [], []];
  const good = {
    staged, mode: "kernel", planner: Array(5).fill("kernel"), allocations: 1, offers: 1, receives: 1,
    observed: kinds.map((kind, i) => ({ mode: "kernel", kind, agrees: true,
      frozen: true, pending: staged[i].length, applied: staged[i].length })),
    effects: ["queue_after_active"], first: [0, 1], final: [0, 1, 2], finished: Array(5).fill("completed"),
    states: ["claimed", "claimed", "claimed", "unobserved", "pending"],
    before: { changes: 5, messages: 1, runs: 1, attempts: 0, outbox: 0 },
    after: { changes: 25, messages: 2, runs: 2, attempts: 0, outbox: 0 },
  };
  check(good, "kernel");
  const faults = [
    row => { row.planner[0] = "native"; },
    row => { row.observed[1].applied--; },
    row => { row.observed[3].kind = "reserve"; },
    row => { row.states[4] = "claimed"; },
    row => { row.observed[2].agrees = false; },
    row => { row.observed[2].frozen = false; },
    row => { row.first.reverse(); },
    row => { row.final[2] = 1; },
    row => { row.offers++; },
    row => { row.allocations++; },
    row => { row.receives = 0; },
    row => { row.after.runs++; },
  ];
  for (const fault of faults) {
    const trial = structuredClone(good);
    fault(trial);
    assert.throws(() => check(trial, "kernel"), assert.AssertionError);
  }
  const reject = { mode: "incomplete", refused: true, planner: ["kernel"], staged, effects: [],
    offers: 0, receives: 0, before: good.before, after: good.before };
  refusal(reject);
  assert.throws(() => refusal({ ...reject, after: good.after }), assert.AssertionError);
  console.log(JSON.stringify({ accepted: 2, rejected: faults.length + 1 }));
} else {
  const read = mode => JSON.parse(readFileSync(join(folder, "t3-cohort-" + mode + ".json"), "utf8"));
  const original = check(read("native"), "native");
  for (const mode of modes.slice(1)) assert.deepEqual(check(read(mode), mode), original);
  refusal(read("incomplete"));
  console.log(JSON.stringify({ path: "TC07", modes, kinds, uncommitted: original.staged[1],
    incomplete: "refused", receiver: original.effects }));
}
