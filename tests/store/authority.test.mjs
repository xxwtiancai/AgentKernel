import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openStore } from "agentkernel-scheduler/sqlite";
import { createRoster, updateRoster } from "agentkernel-scheduler/v2";

const scope = "review";
const host = "@host";
const caps = { routes: ["queue"], cancel: true, lookup: true, dedup: false };
const targets = {
  owner: { state: "idle", instance: "desktop-1", caps },
  worker: { state: "idle", instance: "worker-1", caps },
};
const facts = (principal, extra) => ({
  mode: "L2", namespace: "editor", generation: 1, principal, instance: targets[principal]?.instance ?? host,
  authorized: true, nowMs: 100, policy: "review", capacity: 1, targets, ...extra,
});
const replacement = name => facts(host, {
  targets: { ...targets, [name]: { ...targets[name], instance: name + "-replacement" } },
});

function scenario(t, { roster, wake = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "ak-authority-"));
  const file = join(directory, "state.db");
  let store = openStore(file, scope);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  function reopen() {
    store.close();
    store = openStore(file, scope);
    return store;
  }
  const endpoints = wake ? {
    ...targets, owner: { ...targets.owner, caps: { ...caps, routes: ["wake"] } },
  } : targets;
  function context(actor) {
    return facts(actor, { targets: endpoints, roster, memberGeneration: roster && actor !== host ? 1 : undefined });
  }
  let id = 0;
  function apply(actor, fact) {
    const decision = store.apply({ schema: 2, id: String(++id), scope, actor, fact }, context(actor));
    assert.equal(decision.outcome, "applied");
    return decision.actions;
  }
  apply("owner", { kind: "submit", task: "T", lane: "L", to: "worker", input: "patch", after: [] });
  const [start] = apply(host, { kind: "tick" });
  assert.equal(store.claim(start.id, context(host)).intent.kind, "start");
  const { attempt, grant } = start.intent;

  function accept(evidence = "accepted") {
    return apply(host, { kind: "receipt", action: start.id, evidence });
  }
  function complete() {
    accept();
    const actions = apply("worker", { kind: "report", attempt, grant, outcome: "succeeded", result: "private" });
    apply(host, { kind: "release", grant });
    return actions;
  }
  const stop = () => apply("owner", { kind: "stop", task: "T", epoch: 0 });
  return { open: reopen, apply, accept, complete, stop, hostFacts: context(host), start };
}

test("F02 a pending result cannot move to a replacement endpoint with the same owner ID", t => {
  const s = scenario(t);
  const [notice] = s.complete();
  assert.equal(notice.intent.kind, "deliver");
  const store = s.open();
  assert.equal(store.claim(notice.id, replacement("owner")), undefined);
  assert.equal(store.read().graph.tasks[0].result, "private");
  assert.deepEqual(store.claim(notice.id, s.hostFacts).intent, notice.intent);
});

test("R10 an unknown dispatch must be checked against the original worker instance", t => {
  const s = scenario(t);
  const [query] = s.accept("unknown");
  assert.equal(query.intent.kind, "inspect");
  const store = s.open();
  assert.equal(store.claim(query.id, replacement("worker")), undefined);
  assert.equal(store.read().graph.attempts[0].grant, s.start.intent.grant);
  assert.equal(store.claim(query.id, s.hostFacts).intent.original, s.start.id);
});

for (const stop of [false, true]) {
  test("F06 completed work survives restart with " + (stop ? "a stop barrier" : "its pending wake"), t => {
    const s = scenario(t, { wake: true });
    s.complete();
    if (stop) s.stop();
    const store = s.open();
    const actions = s.apply(host, { kind: "tick" });
    const calls = actions.map(a => store.claim(a.id, s.hostFacts)?.intent.target);
    assert.deepEqual(calls, stop ? [] : ["owner"]);
    const task = store.read().graph.tasks.find(t => t.id === "T");
    assert.deepEqual([task.status, task.result], ["succeeded", "private"]);
    assert.deepEqual(s.apply(host, { kind: "tick" }), []);
  });
}

test("F13 a cancellation cannot target a newly registered worker reusing the same endpoint", t => {
  function admin(r, operation) {
    return updateRoster(r, operation, { admin: true, scope, nowMs: 100, revision: r.revision });
  }
  function joinMember(r, id, generation, action) {
    return admin(r, { kind: "join", member: {
      id, generation, instance: targets[id].instance, role: id, visibility: "managed",
      permissions: [{ action, target: "worker", generation }],
    } });
  }
  const roster = joinMember(joinMember(createRoster(scope), "worker", 1, "report"), "owner", 1, "delegate");
  const s = scenario(t, { roster });
  s.accept();
  const [cancel] = s.stop();
  assert.equal(cancel.intent.kind, "cancel");
  const store = s.open();
  const departed = admin(roster, { kind: "leave", id: "worker" });
  const replacementRoster = joinMember(departed, "worker", 2, "report");
  assert.equal(store.claim(cancel.id, facts(host, { roster: replacementRoster })), undefined);
  assert.equal(store.read().graph.attempts[0].stopRequested, true);
  assert.equal(store.read().graph.attempts[0].grant, s.start.intent.grant);
});
