import test from "node:test";
import assert from "node:assert/strict";
import { createDomain, decide, decidePart } from "agentkernel-scheduler/v2";

const caps = { routes: ["queue"], lookup: true, dedup: true, cancel: true };
const targets = Object.fromEntries(["A", "B", "W", "X"].map(name => [
  name, { state: "idle", instance: name, caps },
]));
const submit = (task, lane = "A", extra = {}) =>
  ({ kind: "submit", task, lane, to: "W", input: task, after: [], ...extra });
const tick = { kind: "tick" };
function host(mode = "L2") {
  let state = createDomain("S");
  let seq = 0;
  function apply(actor, fact, changes = {}, id = String(++seq)) {
    const event = { schema: 2, scope: "S", actor, id, fact };
    const context = { mode, namespace: "sdk", principal: actor, instance: actor, authorized: true,
      generation: 1, policy: "default", capacity: 2, targets, nowMs: 0, ...changes };
    const before = structuredClone(state);
    const decision = decide(state, event, context);
    assert.deepEqual(state, before);
    state = decision.next;
    return decision;
  }
  return {
    apply, get state() { return state; },
    start(name, extra) {
      apply("A", submit(name, "A", extra));
      const start = apply("@host", tick).actions.find(a => a.intent.task === name);
      assert.ok(start);
      apply("@host", { kind: "receipt", action: start.id, evidence: "accepted" });
      return start.intent;
    },
  };
}

for (const mode of ["L2", "L3"]) {
  test("R01 " + mode + " rotates parent groups and never replays a tick", () => {
    const h = host(mode);
    for (const name of ["A1", "A2", "A3", "B1"]) h.apply(name[0], submit(name, name[0]));
    const d = h.apply("@host", tick, {}, "cycle");
    assert.deepEqual(d.actions.map(a => a.intent.task), ["A1", "B1"]);
    assert.equal(new Set(d.actions.map(a => a.intent.grant)).size, 2);
    const again = h.apply("@host", tick, { capacity: 4 }, "cycle");
    assert.equal(again.outcome, "duplicate");
    assert.deepEqual(again.actions, []);
    assert.deepEqual(again.next, d.next);
    assert.equal(again.decisionId, d.decisionId);
    assert.deepEqual(h.apply("@host", tick).actions, []);
  });
}

test("R08 only an authorized handoff moves control and the result destination", () => {
  const h = host();
  const { attempt, grant } = h.start("task");
  const move = { kind: "handoff", task: "task", epoch: 0, to: "B" };
  assert.throws(() => h.apply("A", move, { authorized: false }));
  assert.equal(h.state.graph.tasks[0].owner, "A");
  h.apply("A", move);
  const post = { kind: "post", mail: { kind: "question", task: "task", attempt,
    from: "W", to: "B", followOwner: true, id: "Q", body: "Which version?" } };
  assert.equal(h.apply("W", post).actions[0].intent.target, "B");
  const old = h.apply("A", { kind: "stop", task: "task", epoch: 0 });
  assert.equal(old.outcome, "stale");
  assert.deepEqual(old.actions, []);
  const report = { kind: "report", attempt, grant, outcome: "succeeded", result: "R" };
  assert.equal(h.apply("W", report, { instance: "old" }).outcome, "stale");
  const done = h.apply("W", report);
  assert.deepEqual(done.actions.map(a => a.intent.target), ["B"]);
  assert.equal(done.next.graph.tasks[0].result, "R");
  assert.equal(h.apply("W", { ...report, result: "other" }).outcome, "conflict");
  assert.equal(h.state.graph.tasks[0].result, "R");
});

test("F02 authority comes before command replay and keys bind canonical payloads", () => {
  const h = host();
  const first = h.apply("A", submit("a"), {}, "key");
  assert.throws(() => h.apply("A", submit("a"), { authorized: false }, "key"));
  assert.throws(() => h.apply("A", submit("a"), { principal: "B" }, "key"));
  assert.throws(() => h.apply("A", submit("b"), { generation: 2 }));
  assert.equal(h.apply("A", submit("b"), {}, "key").outcome, "conflict");
  assert.deepEqual(h.state, first.next);
  assert.equal(h.apply("A", submit("b"), { namespace: "second" }, "key").outcome, "applied");
  assert.equal(h.state.graph.tasks.length, 2);
});

test("F15 a rejection satisfies a verdict dependency only, without clearing manual holds", () => {
  const h = host();
  const { attempt, grant } = h.start("review", { version: "v1" });
  for (const [task, condition] of [["summary", "verdict"], ["publish", "approved"]]) {
    h.apply("A", submit(task, "A", { requires: [{ task: "review", condition, version: "v1" }] }));
  }
  const hold = { kind: "hold", id: "manual", task: "summary", epoch: 0 };
  h.apply("A", hold);
  h.apply("W", { kind: "report", attempt, grant, outcome: "succeeded", result: "feedback" });
  h.apply("@host", { kind: "release", grant });
  assert.deepEqual(h.apply("@host", tick).actions, []);
  const verdict = { kind: "verdict", task: "review", attempt, grant, decision: "reject", version: "v1" };
  assert.equal(h.apply("W", { ...verdict, version: "v2" }).outcome, "stale");
  h.apply("W", verdict);
  assert.equal(h.apply("W", { ...verdict, decision: "approve" }).outcome, "conflict");
  assert.deepEqual(h.apply("@host", tick).actions, []);
  h.apply("A", { ...hold, kind: "unhold" });
  assert.deepEqual(h.apply("@host", tick).actions.map(a => a.intent.task), ["summary"]);
});

test("F14 one responsibility cannot write state or read an unrelated input", () => {
  const message = { kind: "question", id: "Q", from: "W", to: "A", task: "T",
    body: "?", attempt: "attempt", delivery: "pending" };
  const facts = { kind: "delivery", message, target: targets.A,
    get candidates() { throw new Error("read the queue"); } };
  const before = structuredClone(message);
  assert.deepEqual(decidePart(facts), { kind: "deliver", route: "queue", target: "A", message: "Q" });
  assert.deepEqual(message, before);
  assert.deepEqual(decidePart({ kind: "delivery", message, target: { ...targets.A, state: "held" } }),
    { kind: "wait" });
  assert.throws(() => decidePart({ kind: "tick" }));
});

test("R03 replayed answer cannot activate an unrelated candidate or create a new decision", () => {
  const h = host();
  const { attempt, grant } = h.start("parent");
  h.apply("W", { kind: "park", attempt, grant, open: [
    { kind: "question", id: "Q", body: "Go?", to: "A" },
  ], waitFor: [{ kind: "question", id: "Q" }] });
  h.apply("A", submit("other", "B"));
  const answer = id => ({ kind: "post", mail: {
    kind: "answer", id, replyTo: "Q", from: "A", to: "W", task: "parent", attempt, body: "yes",
  } });
  const first = h.apply("A", answer("first"), { capacity: 0 });
  const second = h.apply("A", answer("second"));
  assert.equal(second.outcome, "duplicate");
  assert.deepEqual(second.next, first.next);
  assert.deepEqual(second.actions, []);
  const actions = h.apply("@host", tick).actions;
  assert.deepEqual(actions.map(a => a.intent.kind), ["start", "resume"]);
});

test("F14 readiness does not touch the mailbox or allocate a grant", () => {
  const selected = { kind: "readiness", task: "T", dependencies: [{ id: "A", status: "succeeded" }],
    gates: [{ id: "Q", task: "T", to: "P" }], holds: [],
    get message() { throw new Error("read the mailbox"); } };
  assert.deepEqual(decidePart(selected), { kind: "wait" });
  selected.gates[0].answer = "";
  assert.deepEqual(decidePart(selected), { kind: "ready" });
  selected.holds.push({ id: "user", task: "T" });
  assert.deepEqual(decidePart(selected), { kind: "wait" });
});

test("F14 shadow and single dispatch selection cannot consume a pending question", () => {
  const h = host();
  const { attempt } = h.start("work");
  h.apply("A", submit("other", "B"));
  const question = { kind: "question", task: "work", attempt, from: "W", to: "A", id: "Q", body: "Go?" };
  const pending = h.apply("W", { kind: "post", mail: question }, { targets: { W: targets.W } });
  assert.deepEqual(pending.actions, []);
  const before = structuredClone(h.state);
  const { tasks, attempts, laneOrder, lastLane, mail } = h.state.graph;
  const input = { kind: "selection", tasks, attempts, laneOrder, lastLane, targets, capacity: 2,
    get mail() { throw new Error("read a message"); } };
  assert.deepEqual(decidePart(input), { kind: "select", task: "other" });
  assert.deepEqual(decidePart({ kind: "delivery", message: mail[0], target: targets.A }),
    { kind: "deliver", target: "A", route: "queue", message: "Q" });
  assert.deepEqual(h.state, before);
  const actual = h.apply("@host", tick);
  assert.deepEqual(actual.actions.map(a => a.intent.kind), ["deliver", "start"]);
});

test("F11 discovery only applies to the same authorized invocation and operation", () => {
  const request = { scope: "S", build: "1.2", deployment: "local", entry: "review.tool",
    principal: "user", generation: 1, target: "worker-1", policy: "v1",
    operation: "request", params: { version: "v1", path: "patch" } };
  const evidence = { request: structuredClone(request), allowed: true };
  const check = change => decidePart({ kind: "capability", request: { ...request, ...change }, evidence });
  assert.deepEqual(check({ params: { path: "patch", version: "v1" } }), { kind: "allowed" });
  for (const field of Object.keys(request)) {
    const different = field === "generation" ? 2 : field === "operation" ? "approve" : "changed";
    assert.deepEqual(check({ [field]: different }), { kind: "unknown" });
  }
  evidence.allowed = false;
  assert.deepEqual(check({}), { kind: "denied" });
  assert.deepEqual(decidePart({ kind: "capability", request }), { kind: "unknown" });
});

test("K01 an idle target and a visible tool cannot replace an actual invocation grant", () => {
  const h = host();
  const request = { scope: "S", build: "1.2", deployment: "local", entry: "review.tool",
    principal: "A", generation: 1, target: "W", policy: "default",
    operation: "request", params: { version: "v1" } };
  const evidence = { request: { ...request, operation: "view" }, allowed: true };
  assert.throws(() => h.apply("A", submit("review"), { capability: { request, evidence } }));
  assert.equal(h.state.graph.revision, 0);
  evidence.request.operation = "request";
  assert.equal(h.apply("A", submit("review"), { capability: { request, evidence } }).outcome, "applied");
});

test("K01 queue admission rechecks the current proof before allocation", () => {
  const h = host();
  const request = { scope: "S", build: "1", deployment: "local", entry: "edit", principal: "A",
    generation: 1, target: "W", policy: "default", operation: "request", params: { path: "patch" } };
  const evidence = { request: structuredClone(request), allowed: true };
  h.apply("A", submit("T"), { capability: { request, evidence } });
  assert.deepEqual(h.apply("@host", tick).actions, []);
  assert.deepEqual(h.apply("@host", tick, { grants: [{ ...evidence, allowed: false }] }).actions, []);
  assert.deepEqual(h.apply("@host", tick, { policy: "changed", grants: [evidence] }).actions, []);
  assert.deepEqual(h.apply("@host", tick, { grants: [evidence] }).actions.map(a => a.intent.task), ["T"]);
});
