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

function reports(row) {
  assert.equal(row.mode, "reports");
  assert.deepEqual(row.reports, ["duplicate", "conflict", "stale", "stale", "apply", "unknown", "denied"]);
  assert.deepEqual(row.delivered, ["delivered", "delivered", "delivered"]);
  assert.equal(row.deniedFirst, true);
  assert.equal(row.allocations, 1);
  assert.equal(row.offers, 1);
  assert.equal(row.receives, 1);
  assert.equal(row.after.messages, row.before.messages + 1);
  assert.equal(row.after.runs, row.before.runs + 1);
  assert.deepEqual(row.effects, ["queue_after_active"]);
  assert.ok(row.staged[1].includes("run.updated") && row.staged[1].includes("subagent.updated"));
  assert.deepEqual(row.observed.map(r => [r.kind, r.frozen, r.agrees, r.pending === r.applied]),
    ["reserve", "merge", "merge"].map(kind => [kind, true, true, true]));
}

function changed(row, phase) {
  assert.equal(row.hit, phase);
  assert.equal(row.mode, phase);
  assert.equal(row.active, 2);
  assert.equal(row.lateRejected, true);
  assert.equal(row.offers, 1);
  assert.equal(row.receives, 1);
  assert.equal(row.allocations, phase === "drain" ? 1 : 2);
  assert.equal(row.denials, phase === "paused" ? 2 : 1);
  assert.deepEqual(row.effects, ["queue_after_active"]);
  assert.equal(row.after.runs, row.before.runs + 1);
  assert.equal(row.after.messages, row.before.messages + 1);
  assert.equal(row.after.attempts, row.before.attempts);
  if (phase !== "drain") {
    assert.equal(row.rolledBack, true);
    assert.deepEqual(row.planner.slice(-2), ["native", "native"]);
    assert.deepEqual(row.planner.slice(0, -2), phase === "paused" ? ["kernel", "kernel"] : ["kernel"]);
  } else assert.deepEqual(row.planner, ["kernel", "kernel"]);
  if (phase === "paused") {
    assert.ok(row.stop.writer > 1 && row.stop.controller > 1);
    assert.notEqual(row.stop.writer, row.stop.controller);
    assert.deepEqual([row.stop.state, row.stop.before, row.stop.after], ["T", 1, 2]);
  }
}

function dual(row, mode) {
  assert.equal(row.mode, mode);
  assert.equal(row.pending, true);
  assert.ok(row.allocations && row.derived);
  assert.ok(row.allocations.event > 0 && row.derived.delegatedTaskNode > 0 &&
    row.derived.delegatedTaskThread > 0 && row.derived.delegatedTaskMessage > 0);
  for (const counters of [row.allocations, row.derived]) {
    for (const count of Object.values(counters)) assert.ok(Number.isSafeInteger(count) && count > 0);
  }
  assert.ok(Number.isSafeInteger(row.before.sequence) && Number.isSafeInteger(row.before.parent));
  assert.ok(row.before.sequence >= row.before.parent && row.before.parent > 0);
  const roles = ["delivery", "dispatch"];
  const selected = roles.filter(role => mode === "both" || mode === "withdraw" || mode === "shadow" || mode === role);
  assert.deepEqual(row.decisions, selected.map(role => ({
    role, generation: 1, mode: mode === "shadow" ? "shadow" : "kernel", allowed: true, agrees: true,
  })));
  const { byRole } = row;
  assert.ok(byRole.delivery["allocations.event"] > 0 && byRole.dispatch["allocations.event"] > 0);
  for (const counter of ["allocations", "derived"]) {
    for (const [name, count] of Object.entries(row[counter])) {
      const key = counter + "." + name;
      assert.equal((byRole.delivery[key] ?? 0) + (byRole.dispatch[key] ?? 0), count);
    }
  }
  assert.equal(row.after.attempts, row.before.attempts);
  if (mode === "withdraw") {
    assert.deepEqual(row.entry, []);
    assert.equal(row.questions, 0);
    assert.equal(row.children, 0);
    for (const key of ["runs", "messages", "outbox", "sequence", "parent"]) assert.equal(row.after[key], row.before[key]);
    return;
  }
  assert.equal(row.entry.length, 1);
  const [{ roles: guarded, events, effects }] = row.entry;
  assert.deepEqual(guarded, mode === "native" ? [] : roles);
  assert.ok(events.includes("thread.created") && events.includes("subagent.updated"));
  assert.equal(events.filter(type => type === "run.created").length, 2);
  assert.equal(row.after.sequence - row.before.sequence, events.length);
  assert.ok(row.after.parent > row.before.parent && row.after.parent <= row.after.sequence);
  assert.ok(row.allocations.event >= events.length);
  assert.ok(row.childSequence > row.before.sequence && row.childSequence <= row.after.sequence);
  assert.equal(row.after.runs, row.before.runs + 2);
  assert.equal(row.after.messages, row.before.messages + 2);
  assert.equal(row.children, 1);
  assert.equal(row.questions, 1);
  assert.equal(row.bound, true);
  assert.equal(row.queued, "queued");
  assert.ok(typeof row.childStatus === "string" && row.childStatus !== "queued");
  assert.ok(effects > 0);
  return { events, effects, before: row.before, after: row.after, child: row.childStatus,
    allocations: row.allocations, derived: row.derived, byRole, childSequence: row.childSequence };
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
  const paused = { hit: "paused", mode: "paused", active: 2, lateRejected: true, offers: 1, receives: 1,
    allocations: 2, denials: 2, effects: good.effects, after: good.after, before: good.before,
    rolledBack: true, planner: ["kernel", "kernel", "native", "native"],
    stop: { writer: 3, controller: 4, state: "T", before: 1, after: 2 } };
  changed(paused, "paused");
  for (const patch of [{ denials: 1 }, { rolledBack: false }, { lateRejected: false }, { active: 1 },
    { stop: { ...paused.stop, state: "S" } }, { stop: { ...paused.stop, controller: 3 } }]) {
    assert.throws(() => changed({ ...paused, ...patch }, "paused"), assert.AssertionError);
  }
  const dualSample = { mode: "delivery", pending: true, decisions: [
    { role: "delivery", generation: 1, mode: "kernel", allowed: true, agrees: true },
  ], entry: [{ roles: ["delivery", "dispatch"], effects: 1,
    events: ["thread.created", "subagent.updated", "run.created", "run.created"] }],
  children: 1, questions: 1, bound: true, queued: "queued", childStatus: "starting",
  childSequence: 16,
  byRole: { delivery: { "allocations.event": 1 }, dispatch: { "allocations.event": 3, "derived.delegatedTaskNode": 1,
    "derived.delegatedTaskMessage": 1, "derived.delegatedTaskThread": 1 } },
  allocations: { event: 4 }, derived: { delegatedTaskNode: 1, delegatedTaskMessage: 1, delegatedTaskThread: 1 },
  before: { ...good.before, sequence: 12, parent: 8 },
  after: { ...good.after, messages: 3, runs: 3, sequence: 16, parent: 14 } };
  const reference = dual(dualSample, "delivery");
  const discarded = structuredClone(dualSample);
  discarded.allocations.message = 1;
  discarded.byRole.delivery["allocations.message"] = 1;
  assert.throws(() => assert.deepEqual(dual(discarded, "delivery"), reference), assert.AssertionError);
  for (const patch of [{ decisions: [] }, { entry: [...dualSample.entry, ...dualSample.entry] },
    { entry: [{ ...dualSample.entry[0], roles: ["delivery"] }] }, { children: 2 }, { questions: 0 }]) {
    assert.throws(() => dual({ ...dualSample, ...patch }, "delivery"), assert.AssertionError);
  }
  const reviewed = { ...good, mode: "reports", deniedFirst: true,
    observed: good.observed.slice(0, 3), delivered: Array(3).fill("delivered"),
    reports: ["duplicate", "conflict", "stale", "stale", "apply", "unknown", "denied"] };
  reports(reviewed);
  for (const patch of [{ deniedFirst: false }, { delivered: ["delivered"] },
      { reports: reviewed.reports.with(1, "duplicate") }, { reports: reviewed.reports.with(3, "apply") }]) {
    assert.throws(() => reports({ ...reviewed, ...patch }), assert.AssertionError);
  }
  console.log(JSON.stringify({ accepted: 5, rejected: faults.length + 17 }));
} else {
  const read = mode => JSON.parse(readFileSync(join(folder, "t3-cohort-" + mode + ".json"), "utf8"));
  const original = check(read("native"), "native");
  for (const mode of modes.slice(1)) assert.deepEqual(check(read(mode), mode), original);
  refusal(read("incomplete"));
  reports(read("reports"));
  for (const phase of ["race", "drain"]) changed(read(phase), phase);
  const pauses = [1, 2, 3].map(i => read("paused-" + i));
  for (const trial of pauses) changed(trial, "paused");
  const pair = mode => dual(JSON.parse(readFileSync(join(folder, "t3-dual-" + mode + ".json"), "utf8")), mode);
  const host = pair("native");
  for (const lane of ["shadow", "delivery", "dispatch", "both"]) assert.deepEqual(pair(lane), host);
  pair("withdraw");
  const discarded = pair("discard");
  assert.equal(discarded.allocations.message, (host.allocations.message ?? 0) + 1);
  assert.throws(() => assert.deepEqual(discarded, host), assert.AssertionError);
  assert.equal(discarded.byRole.delivery["allocations.message"],
    (host.byRole.delivery["allocations.message"] ?? 0) + 1);
  const corrected = structuredClone(discarded);
  for (const [counts, field] of [[corrected.allocations, "message"], [corrected.byRole.delivery, "allocations.message"]]) {
    if (--counts[field] === 0) delete counts[field];
  }
  assert.deepEqual(corrected, host);
  console.log(JSON.stringify({ path: "TC07", modes, kinds, uncommitted: original.staged[1],
    reports: read("reports").reports, discarded: discarded.allocations,
    interrupted: pauses.map(row => row.stop), simultaneous: host,
    incomplete: "refused", receiver: original.effects }));
}
