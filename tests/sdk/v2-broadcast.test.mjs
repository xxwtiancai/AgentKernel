import assert from "node:assert/strict";
import test from "node:test";
import { createDomain, createRoster, decide, updateRoster, readInbox } from "agentkernel-scheduler/v2";

const scope = "review", host = "@host";
const caps = { routes: ["queue"], lookup: true, dedup: false, cancel: false };
function fixture(store) {
  let state = createDomain(scope);
  let roster = createRoster(scope), seq = 0;
  const targets = {};
  function change(operation) {
    roster = updateRoster(roster, operation, { scope, admin: true, revision: roster.revision, nowMs: 1 });
  }
  function add(id, generation = 1, visibility = "managed") {
    const instance = id + generation;
    change({ kind: "join", member: { id, generation, instance, role: "reviewer", visibility,
      permissions: id === "lead" ? ["A", "B", "C"].map(target => ({ target, generation: 1, action: "send" })) : [] } });
    targets[id] = { instance, state: "idle", caps };
  }
  const facts = (actor = host) => ({
    mode: "L2", namespace: "broadcast", policy: "one", generation: 1, authorized: true,
    targets, capacity: 2, roster, nowMs: 1, principal: actor, instance: targets[actor]?.instance ?? host,
    ...(actor !== host && { memberGeneration: roster.members.find(m => m.id === actor && m.leftAtRevision === undefined).generation }),
  });
  const apply = (actor, fact, id = String(++seq)) => {
    const event = { scope, actor, fact, id, schema: 2 };
    const result = store ? store.apply(event, facts(actor)) : decide(state, event, facts(actor));
    state = result.next;
    return result;
  };
  for (const name of ["lead", "A"]) add(name);
  add("hidden", 1, "hidden");
  add("unrelated");
  return {
    add, targets, facts, apply, read: () => state,
    remove: id => change({ kind: "leave", id }),
    tick: () => apply(host, { kind: "tick" }),
  };
}
const broadcast = (id, freeze, priority = "normal") => ({
  kind: "broadcast", id, body: "review", audience: { kind: "role", role: "reviewer" }, freeze, priority,
});

if (Number(process.versions.node.split(".")[0]) >= 24) {
  test("F09 revoking one recipient after freezing a batch never grants its copy to a replacement", async t => {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const store = openStore(":memory:", scope);
    t.after(() => store.close());
    const h = fixture(store);
    h.add("B");
    h.apply("lead", broadcast("visible", "delivery"));
    const [first, second] = h.tick().actions;
    assert.deepEqual([first.intent.target, second.intent.target], ["A", "B"]);
    h.remove("A");
    h.add("A", 2);
    assert.equal(store.claim(first.id, h.facts()), undefined);
    const changed = h.tick().next;
    const query = { scope, actor: "A", generation: 2, instance: "A2", revision: changed.graph.revision, limit: 5 };
    assert.deepEqual(readInbox(changed, query, h.facts("A")).items, []);
    assert.equal(changed.graph.mail.find(m => m.to === "A").delivery, "suppressed");
    assert.equal(store.claim(second.id, h.facts()).intent.target, "B");
    h.remove("lead");
    assert.deepEqual(readInbox(store.read(), { ...query, actor: "B", generation: 1, instance: "B1",
      revision: store.read().graph.revision }, h.facts("B")).items, []);
  });
}

test("F09 snapshot timing, closed audiences and retries never send to replacement or unapproved members", () => {
  const h = fixture();
  h.targets.A.state = "offline";
  const early = broadcast("first", "submit"), late = broadcast("second", "delivery");
  assert.deepEqual(h.apply("lead", early, "post").actions, []);
  assert.deepEqual(h.apply("lead", late).actions, []);
  assert.deepEqual(h.tick().actions, []);
  h.add("B");
  assert.deepEqual(h.tick().actions.map(a => a.intent.target), ["B"]);
  h.add("C");
  h.targets.A.state = "idle";
  assert.deepEqual(h.tick().actions.map(a => a.intent.target), ["A", "A"]);
  assert.equal(h.apply("lead", early, "post").outcome, "duplicate");
  assert.deepEqual(h.tick().actions, []);
  assert.deepEqual(h.read().broadcasts.map(group => group.recipients.map(r => r.to)), [["A"], ["A", "B"]]);
  assert.deepEqual(h.read().graph.mail.map(m => m.to), ["A", "A", "B"]);
});

test("M04.1 empty audiences remain queryable, later joins cannot inherit a submitted copy", () => {
  const h = fixture();
  const command = { ...broadcast("empty", "submit"), audience: { kind: "members", members: ["C"] } };
  assert.deepEqual(h.apply("lead", command).actions, []);
  h.add("C");
  assert.deepEqual(h.tick().actions, []);
  assert.deepEqual(h.read().broadcasts[0].recipients, []);
  assert.throws(() => h.apply("lead", command));
  assert.throws(() => h.apply("lead", { ...command, id: "two", audience: { kind: "members", members: ["A", "A"] } }));
});

test("M04.3 priority selects the most urgent copy without consuming it", () => {
  const h = fixture();
  h.apply("lead", broadcast("normal", "submit"));
  h.apply("lead", broadcast("urgent", "submit", "urgent"));
  const before = structuredClone(h.read());
  const query = { scope, actor: "A", generation: 1, instance: "A1", revision: before.graph.revision, limit: 1 };
  const first = readInbox(before, query, h.facts("A"));
  const priority = readInbox(before, { ...query, order: "priority" }, h.facts("A"));
  assert.equal(first.items[0].id, before.graph.mail[0].id);
  assert.equal(priority.items[0].id, before.graph.mail[1].id);
  assert.equal(readInbox(before, { ...query, after: priority.next }, h.facts("A")).kind, "unknown");
  assert.deepEqual(h.read(), before);
});

test("F09 a stale transport cannot remove authorized recipients from either snapshot", () => {
  for (const freeze of ["submit", "delivery"]) {
    const h = fixture();
    h.add("B");
    h.targets.A.instance = "superseded";
    const submitted = h.apply("lead", broadcast("work", freeze));
    const result = freeze === "submit" ? submitted : h.tick();
    assert.deepEqual(result.actions.map(action => action.intent.target), ["B"]);
    assert.deepEqual(h.read().broadcasts[0].recipients.map(copy => copy.to), ["A", "B"]);
    assert.equal(h.read().graph.mail[0].delivery, "pending");
    h.targets.A.instance = "A1";
    assert.deepEqual(h.tick().actions.map(action => action.intent.target), ["A"]);
    assert.deepEqual(h.tick().actions, []);
  }
});

if (Number(process.versions.node.split(".")[0]) >= 24) {
  test("F13 revoking a sender preserves the first uncertain effect until it can be reconciled", async t => {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const store = openStore(":memory:", scope);
    t.after(() => store.close());
    const h = fixture(store);
    const [first] = h.apply("lead", broadcast("first", "submit")).actions;
    assert.equal(store.claim(first.id, h.facts()).state, "inflight");
    h.apply(host, { kind: "receipt", action: first.id, evidence: "unknown" });
    assert.deepEqual(h.apply(host, { kind: "redeliver", action: first.id, validUntilMs: 101 }).actions, []);
    h.targets.A.caps = { ...caps, dedup: true };
    const [again] = h.apply(host, { kind: "redeliver", action: first.id, validUntilMs: 101 }).actions;
    assert.equal(again.id, first.id);
    h.remove("lead");
    h.tick();
    assert.equal(store.claim(first.id, h.facts()), undefined);
    assert.deepEqual(store.unresolved(h.facts()).map(item => item.action), [first.id]);
    assert.equal(h.apply(host, { kind: "receipt", action: first.id, sendGeneration: 1,
      evidence: "accepted" }).outcome, "applied");
    assert.deepEqual(store.unresolved(h.facts()), []);
    assert.deepEqual(h.tick().actions, []);
  });
}
