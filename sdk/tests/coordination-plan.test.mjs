import test from "node:test";
import assert from "node:assert/strict";
import { plan } from "agentkernel-scheduler/coordination";

const empty = () => ({
  schema: 1, scope: "project", revision: 0, tasks: [], attempts: [], mail: [], pending: [],
});
const target = (state, routes = ["queue"]) => ({
  state, caps: { routes, lookup: true, dedup: false, cancel: true },
});
const context = () => ({
  nowMs: 100, capacity: 1, admission: "kernel", eligible: [],
  targets: {
    lead: target("busy"), next: target("busy"), reviewer: target("busy"),
    w1: target("idle"), w2: target("idle"), w3: target("idle"), w4: target("idle"),
  },
});
const event = (id, actor, fact) => ({ schema: 1, scope: "project", id, actor, fact });
const submit = (task, to = "w1", lane = "A", after = []) =>
  ({ kind: "submit", task, lane, to, input: "input/" + task, after });
const starts = decision => decision.actions.filter(a => ["start", "resume"].includes(a.intent.kind));

// Keep the host's candidate set explicit. A decision cannot reuse the last call's eligibility.
function host(options = {}) {
  const ctx = { ...context(), ...options };
  let snapshot = empty();
  let seq = 0;
  const apply = (actor, fact, eligible = []) => {
    const decision = plan(snapshot, event("event-" + ++seq, actor, fact), { ...ctx, eligible });
    assert.equal(decision.expectedRevision, snapshot.revision);
    assert.ok(starts(decision).length <= 1);
    snapshot = decision.next;
    return decision;
  };
  return {
    ctx, apply,
    get state() { return snapshot; },
    task: id => snapshot.tasks.find(t => t.id === id),
    attempt: id => snapshot.attempts.find(a => a.id === id),
    tick: (...eligible) => apply("@host", { kind: "tick" }, eligible),
    receipt: (action, evidence, info) =>
      apply("@host", { kind: "receipt", action: action.id, evidence, ...info }),
    release: grant => apply("@host", { kind: "release", grant }),
  };
}

test("a replay on the same inputs produces the same reservation without mutating host state", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const args = [h.state, event("tick-1", "@host", { kind: "tick" }), { ...h.ctx, eligible: ["a"] }];
  const before = structuredClone(args);
  const decision = plan(...args);
  assert.deepEqual(args, before);
  assert.deepEqual(plan(...structuredClone(before)), decision);
  const [start] = starts(decision);
  assert.equal(start.intent.task, "a");
  assert.equal(decision.next.tasks[0].current, start.intent.attempt);
  assert.equal(decision.next.attempts[0].grant, start.intent.grant);
  assert.ok(decision.next.pending.some(a => a.id === start.id));
});

test("two slots serve two lanes before a second sibling, regardless of candidate order", () => {
  const h = host({ capacity: 2 });
  for (const [id, worker, lane] of [["a", "w1", "A"], ["b", "w2", "A"], ["c", "w3", "A"], ["d", "w4", "B"]]) {
    h.apply("lead", submit(id, worker, lane));
  }
  const [first] = starts(h.tick("d", "c", "b", "a"));
  const [second] = starts(h.tick("b", "c", "d"));
  assert.equal(first.intent.task, "a");
  assert.equal(second.intent.task, "d");
  assert.notEqual(first.intent.grant, second.intent.grant);
  assert.deepEqual(starts(h.tick("b", "c")), []);
});

test("host admission waits for the host's grant and never launches a second queue on tick", () => {
  const h = host({ admission: "host", capacity: 2 });
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2"));
  assert.deepEqual(starts(h.tick("a", "b")), []);
  const [start] = starts(h.apply("@host", { kind: "admit", task: "b", grant: "host-slot" }, ["a", "b"]));
  assert.equal(start.intent.task, "b");
  assert.equal(start.intent.grant, "host-slot");
  h.receipt(start, "accepted");
  assert.equal(h.attempt(start.intent.attempt).phase, "running");
  assert.deepEqual(starts(h.tick("a")), []);
  assert.equal(h.task("a").status, "ready");
});

test("a successful report unlocks a dependency but only release frees capacity", () => {
  const h = host();
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2", "A", ["a"]));
  const [start] = starts(h.tick("b", "a"));
  h.receipt(start, "accepted");
  assert.equal(h.task("b").status, "blocked");
  h.apply("w1", { kind: "report", attempt: start.intent.attempt, result: "result/a", outcome: "succeeded" });
  assert.equal(h.task("b").status, "ready");
  assert.deepEqual(starts(h.tick("b")), []);
  h.release(start.intent.grant);
  assert.equal(starts(h.tick("b"))[0].intent.task, "b");
});
