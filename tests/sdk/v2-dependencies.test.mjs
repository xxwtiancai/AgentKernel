import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDomain, decide, decodeEvent } from "agentkernel-scheduler/v2";

const scope = "dependencies";
const host = "@host";
const worker = { instance: "W", state: "idle", caps: { routes: [], lookup: false, dedup: false, cancel: false } };
const facts = (principal, extra = {}) => ({
  mode: "L2", namespace: "project", policy: "owner", generation: 1, instance: principal,
  principal, authorized: true, nowMs: 0, capacity: 2, targets: { W: worker }, ...extra,
});
const event = (actor, id, fact) => ({ schema: 2, scope, actor, id, fact });
const submit = (task, extra) => ({ kind: "submit", task, lane: task, to: "W", input: task, after: [], ...extra });
const edit = (task, revision, add, remove = []) =>
  ({ kind: "dependencies", task, epoch: 0, version: "1", revision, add, remove });
const tick = { kind: "tick" };

function domain(mode = "L2") {
  let state = createDomain(scope);
  let seq = 0;
  function send(actor, fact, id = String(++seq), extra = {}) {
    const previous = structuredClone(state);
    let decision;
    try {
      decision = decide(state, event(actor, id, fact), facts(actor, { mode, ...extra }));
    } finally {
      assert.deepEqual(state, previous);
    }
    state = decision.next;
    return decision;
  }
  return { send, get state() { return state; }, get revision() { return state.graph.revision; },
    task: id => state.graph.tasks.find(t => t.id === id) };
}

for (const mode of ["L2", "L3"]) {
  test("M03.1 " + mode + " atomic edge replacement preserves manual blockers and dispatches only on tick", () => {
    const h = domain(mode);
    for (const id of ["A", "B"]) h.send("owner", submit(id));
    h.send("owner", submit("C", { after: ["A"] }));
    const move = edit("C", h.revision, ["B"], ["A"]);
    const first = h.send("owner", move, "switch");
    assert.equal(first.outcome, "applied");
    assert.deepEqual(first.actions, []);
    assert.deepEqual(h.task("C").after, ["B"]);
    assert.equal(h.task("C").status, "blocked");
    assert.equal(h.send("owner", move, "switch").outcome, "duplicate");
    assert.equal(h.send("owner", { ...move, add: ["C"] }, "switch").outcome, "conflict");
    assert.equal(h.state, first.next);
    h.send("owner", { kind: "hold", id: "manual", task: "C", epoch: 0 });
    assert.deepEqual(h.send("owner", edit("C", h.revision, [], ["B"])).actions, []);
    assert.equal(h.task("C").status, "blocked");
    h.send("owner", { kind: "unhold", id: "manual", task: "C", epoch: 0 });
    assert.equal(h.task("C").status, "ready");
    assert.deepEqual(h.state.graph.attempts, []);
    h.send("owner", edit("C", h.revision, ["A", "B"]));
    const starts = h.send(host, tick).actions;
    assert.deepEqual(starts.map(a => a.intent.task), ["A", "B"]);
    for (const start of starts) {
      const { attempt, grant, task } = start.intent;
      h.send(host, { kind: "receipt", action: start.id, evidence: "accepted" });
      h.send("W", { kind: "report", attempt, grant, result: task, outcome: "succeeded" });
      h.send(host, { kind: "release", grant });
      assert.equal(h.task("C").status, task === "A" ? "blocked" : "ready");
    }
    assert.deepEqual(h.send(host, tick).actions.map(a => a.intent.task), ["C"]);
    assert.deepEqual(h.send(host, tick).actions, []);
  });
}

test("F15 reversed edits revalidate the whole graph, including verdict and wait edges", () => {
  const h = domain();
  for (const id of ["A", "B", "C"]) h.send("owner", submit(id));
  const base = h.revision;
  h.send("owner", edit("A", base, ["B"]));
  assert.equal(h.send("owner", edit("B", base, ["A"])).outcome, "stale");
  const before = h.state;
  assert.throws(() => h.send("owner", edit("B", h.revision, ["C", "A"])), /cycle/i);
  assert.throws(() => h.send("owner", edit("A", h.revision, ["missing"], ["B"])), /unknown/i);
  assert.equal(h.state, before);
  h.send("owner", submit("D", { requires: [{ task: "A", condition: "verdict", version: "1" }] }));
  assert.throws(() => h.send("owner", edit("B", h.revision, ["D"])), /cycle/i);
  const [start] = h.send(host, tick, "slot", { capacity: 1 }).actions;
  assert.equal(start.intent.task, "B");
  h.send(host, { kind: "receipt", action: start.id, evidence: "accepted" });
  h.send("W", { kind: "park", attempt: start.intent.attempt, grant: start.intent.grant,
    open: [{ kind: "task", id: "child", to: "W", input: "child", after: [] }],
    waitFor: [{ kind: "task", id: "child" }] });
  assert.equal(h.task("B").status, "waiting");
  assert.throws(() => h.send("W", edit("child", h.revision, ["A"])), /cycle/i);
  assert.equal(h.send("owner", edit("B", h.revision, ["C"])).outcome, "stale");
});

test("M03.4 owner epoch, plan version and prior launches fence edits even after retry", () => {
  const h = domain();
  h.send("owner", submit("A", { version: "v2" }));
  h.send("owner", submit("B"));
  const stale = edit("A", h.revision, ["B"]);
  assert.equal(h.send("owner", stale).outcome, "stale");
  const valid = { ...stale, version: "v2" };
  assert.equal(h.send("stranger", valid).outcome, "stale");
  assert.throws(() => h.send("owner", valid, "denied", { authorized: false }));
  h.send("owner", { kind: "handoff", task: "A", epoch: 0, to: "next" });
  const after = { ...valid, revision: h.revision };
  assert.equal(h.send("owner", after).outcome, "stale");
  assert.equal(h.send("next", { ...after, epoch: 1 }).outcome, "applied");
  h.send("next", { ...edit("A", h.revision, [], ["B"]), epoch: 1, version: "v2" });
  const start = h.send(host, tick).actions.find(a => a.intent.task === "A");
  const change = () => h.send("next", { ...valid, epoch: 1, revision: h.revision });
  assert.equal(change().outcome, "stale");
  h.send(host, { kind: "receipt", action: start.id, evidence: "rejected" });
  assert.equal(change().outcome, "stale");
  assert.equal(h.send("next", { kind: "retry", epoch: 1, task: "A" }).outcome, "applied");
  assert.equal(change().outcome, "stale");
  assert.deepEqual(h.task("A").after, []);
});

test("M20.5 dependency deltas require complete, disjoint identifiers and a pinned revision", () => {
  const change = edit("A", 2, ["B"]);
  const decode = fact => decodeEvent(event("owner", "key", fact));
  assert.deepEqual(decode(change).fact, change);
  for (const invalid of [{ revision: -1 }, { revision: 0.5 }, { other: 1 }, { version: "" },
    { add: [""] }, { remove: [1] }, { add: "B" }, { add: ["B", "B"] }, { remove: ["B"] }, { add: [] }]) {
    assert.throws(() => decode({ ...change, ...invalid }));
  }
  for (const key of Object.keys(change)) {
    const incomplete = { ...change };
    delete incomplete[key];
    assert.throws(() => decode(incomplete));
  }
});

if (Number(process.versions.node.split(".")[0]) >= 24) {
  test("F15 two SQLite processes race reverse edges, then exactly one task can claim", { timeout: 15000 }, async t => {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const dir = mkdtempSync(join(tmpdir(), "ak-graph-"));
    const file = join(dir, "shared.db");
    const writers = [];
    let store = openStore(file, scope);
    t.after(() => {
      for (const child of writers) if (child.exitCode === null) child.kill();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    });
    for (const id of ["A", "B"]) store.apply(event("owner", id, submit(id)), facts("owner"));
    const revision = store.read().graph.revision;
    for (const task of ["A", "B"]) {
      const child = fork(new URL("./v2-dependencies-child.mjs", import.meta.url), [file, scope]);
      writers.push(child);
      const ready = once(child, "message");
      child.send({ command: event("owner", "edit-" + task, edit(task, revision, [task === "A" ? "B" : "A"])),
        facts: facts("owner") });
      const [observedRevision] = await ready;
      assert.equal(observedRevision, revision);
    }
    const results = writers.map(child => once(child, "message").then(([outcome]) => outcome));
    const exits = writers.map(child => once(child, "exit"));
    for (const child of writers) child.send("commit");
    assert.deepEqual((await Promise.all(results)).sort(), ["applied", "stale"]);
    assert.deepEqual(await Promise.all(exits), [[0, null], [0, null]]);
    store.close();
    store = openStore(file, scope);
    const before = store.read();
    assert.equal(before.graph.revision, revision + 1);
    const ready = before.graph.tasks.find(t => t.status === "ready");
    const blocked = before.graph.tasks.find(t => t.status === "blocked");
    assert.deepEqual(blocked.after, [ready.id]);
    assert.throws(() => store.apply(event("owner", "reverse", edit(ready.id, revision + 1, [blocked.id])),
      facts("owner")), /cycle/i);
    assert.deepEqual(store.read(), before);
    const actions = store.apply(event(host, "tick", tick), facts(host)).actions;
    assert.deepEqual(actions.map(a => a.intent.task), [ready.id]);
    assert.equal(store.claim(actions[0].id, facts(host)).intent.task, ready.id);
    assert.equal(store.claim(actions[0].id, facts(host)), undefined);
  });
}
