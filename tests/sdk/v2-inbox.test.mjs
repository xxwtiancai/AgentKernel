import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDomain, createRoster, decide, readInbox, updateRoster } from "agentkernel-scheduler/v2";

const scope = "work";
function fixture(store) {
  let roster = createRoster(scope);
  let state = createDomain(scope);
  let seq = 0;
  function update(op) {
    roster = updateRoster(roster, op, { admin: true, scope, revision: roster.revision, nowMs: 50 });
  }
  function member(id, generation = 1) {
    return { id, generation, role: "reader", visibility: "managed", instance: id + generation, permissions: [] };
  }
  for (const id of ["A", "B", "C"]) update({ kind: "join", member: member(id) });
  const current = actor => roster.members.find(m => m.id === actor && m.leftAtRevision === undefined);
  const read = () => store ? store.read() : state;
  const facts = (actor = "B", extra = {}) => ({
    mode: "L2", generation: 1, nowMs: 100, namespace: "desktop", policy: "restricted", authorized: true,
    principal: actor, roster, capacity: 1, targets: {},
    ...(actor === "@host" ? { instance: "@host" } : {
      instance: current(actor)?.instance, memberGeneration: current(actor)?.generation,
    }), ...extra,
  });
  const query = (extra = {}, actor = "B") => ({
    scope, actor, instance: current(actor)?.instance, generation: current(actor)?.generation,
    revision: read().graph.revision, limit: 10, ...extra,
  });
  function send(actor, fact, id = "event-" + ++seq, authority = facts(actor)) {
    const command = { schema: 2, scope, actor, fact, id };
    const response = store ? store.apply(command, authority) : decide(state, command, authority);
    state = response.next;
    return response;
  }
  const mark = (operation, messages, revision = read().graph.revision) =>
    ({ kind: "inbox", operation, messages, revision });
  const post = (id, to = "B", body = "private " + id, authority) =>
    send("A", { kind: "post", mail: { kind: "note", id, from: "A", to, body } }, undefined, authority);
  return { facts, post, send, mark, read, query, update, member,
    reopen(db) { store = db; },
    page: (extra = {}, authority = facts()) => readInbox(read(), query(extra), authority) };
}
const ids = page => page.items.map(item => item.id);

test("M04.3 preview and search share a stable page without disclosing unauthorized text", () => {
  const f = fixture();
  f.post("one");
  f.post("others", "C");
  f.post("two");
  f.post("three");
  const state = f.read();
  const before = structuredClone(state);
  const first = f.page({ limit: 1 });
  assert.equal(first.kind, "page");
  assert.deepEqual(ids(first), ["one"]);
  assert.equal(first.hasMore, true);
  assert.ok(first.next);
  assert.equal("body" in first.items[0], false);
  assert.deepEqual(ids(f.page({ after: first.next })), ["two", "three"]);
  assert.equal(f.page({ view: "all", after: first.next }).kind, "unknown");
  for (const changed of [{ namespace: "mobile" }, { policy: "new-limits" }]) {
    assert.equal(f.page({ after: first.next }, f.facts("B", changed)).reason, "stale");
  }
  assert.equal(f.page({ bodies: true }).reason, "authority");
  const auth = f.facts("B", { bodyIds: ["one", "others", "three"] });
  assert.deepEqual(f.page({ bodies: true, contains: "private" }, auth).items.map(i => i.body),
    ["private one", "private three"]);
  assert.deepEqual(ids(f.page({ bodies: true, contains: "one" }, auth)), ["one"]);
  assert.deepEqual(ids(f.page({ types: ["question"] })), []);
  assert.deepEqual(f.read(), before);
  f.post("four");
  assert.equal(f.page({ after: first.next }).reason, "stale");
});

test("M04.5 revoked, stale and forged readers cannot inspect protected message bodies", () => {
  const f = fixture();
  f.post("one");
  f.post("foreign", "C");
  const state = f.read();
  const request = f.query({ bodies: true });
  const caller = f.facts("B", { bodyIds: ["one", "foreign"] });
  const trap = () => { throw new Error("unexpected body access"); };
  for (const m of state.graph.mail) Object.defineProperty(m, "body", { get: trap });
  assert.deepEqual(ids(readInbox(state, f.query(), caller)), ["one"]);
  for (const changes of [{ authorized: false }, { namespace: "" }, { policy: undefined }, { targets: undefined },
    { generation: 2 }, { memberGeneration: 2 },
    { instance: "stale" }, { principal: "C" }, { roster: undefined }, { nowMs: 40 },
    { roster: { ...caller.roster, revision: 1 } }, { targets: { B: { instance: "other" } } }]) {
    assert.equal(readInbox(state, request, { ...caller, ...changes }).kind, "unknown");
  }
  for (const changes of [{ scope: "wrong" }, { actor: "C" }, { revision: 0 }, { generation: 2 }]) {
    assert.equal(readInbox(state, { ...request, ...changes, contains: "private" }, caller).kind, "unknown");
  }
  assert.deepEqual(ids(readInbox(state, request, { ...caller, bodyIds: [] })), []);
  f.update({ kind: "leave", id: "B" });
  f.update({ kind: "join", member: f.member("B", 2) });
  assert.equal(readInbox(state, request, f.facts()).kind, "unknown");
  assert.deepEqual(ids(f.page({ bodies: true }, f.facts("B", { bodyIds: ["one"] }))), []);
  assert.equal(f.send("B", f.mark("read", ["one"])).outcome, "stale");
});

test("M04.4 transport acceptance, confirmation and reading are independent evidence", () => {
  const f = fixture();
  const targets = { B: { instance: "B1", state: "idle",
    caps: { routes: ["queue"], lookup: true, cancel: false, dedup: true } } };
  const [delivery] = f.post("notice", "B", "arrived", f.facts("A", { targets })).actions;
  assert.equal(delivery.intent.kind, "deliver");
  f.send("@host", { kind: "receipt", action: delivery.id, evidence: "accepted" }, "ack",
    f.facts("@host", { targets }));
  const [item] = f.page().items;
  assert.equal(item.delivery, "accepted");
  assert.equal(item.readAtMs, undefined);
  assert.equal(item.confirmedAtMs, undefined);
  const confirm = f.mark("confirm", ["notice"]);
  const confirmation = f.send("B", confirm, "confirmed");
  assert.equal(confirmation.outcome, "applied");
  assert.deepEqual(confirmation.actions, []);
  assert.deepEqual(ids(f.page({ view: "unconfirmed" })), []);
  assert.equal(f.page().items[0].confirmedAtMs, 100);
  assert.equal(f.send("B", confirm, "confirmed").outcome, "duplicate");
  assert.equal(f.send("B", { ...confirm, operation: "read" }, "confirmed").outcome, "conflict");
  assert.equal(f.send("B", f.mark("read", ["notice"]), "seen", f.facts("B", { nowMs: 120 })).outcome, "applied");
  assert.deepEqual(ids(f.page()), []);
  const [seen] = f.page({ view: "all" }).items;
  assert.equal(seen.readAtMs, 120);
  assert.equal(seen.confirmedAtMs, 100);
  assert.deepEqual(f.read().graph.tasks, []);
  assert.deepEqual(f.read().graph.pending, []);
  assert.equal(f.read().graph.mail[0].delivery, "accepted");
});

test("M04.3 batch marks do not partially commit or dispatch unrelated messages", () => {
  const f = fixture();
  f.post("mine");
  const earlier = f.mark("read", ["mine"]);
  f.post("second");
  f.post("foreign", "C");
  const before = structuredClone(f.read());
  for (const ids of [["mine", "absent"], ["mine", "foreign"]]) {
    assert.equal(f.send("B", f.mark("read", ids)).outcome, "stale");
  }
  assert.equal(f.send("B", earlier).outcome, "stale");
  assert.throws(() => f.send("B", f.mark("read", [])));
  assert.throws(() => f.send("B", f.mark("read", ["mine", "mine"])));
  assert.deepEqual(f.read(), before);
  const targets = { B: { instance: "B1", state: "idle",
    caps: { routes: ["queue"], lookup: true, cancel: false, dedup: true } } };
  const response = f.send("B", f.mark("read", ["mine", "second"]), "batch", f.facts("B", { targets }));
  assert.equal(response.outcome, "applied");
  assert.deepEqual(response.actions, []);
  assert.deepEqual(f.read().graph.mail, before.graph.mail);
  assert.deepEqual(ids(f.page()), []);
  assert.deepEqual(ids(f.page({ view: "unconfirmed" })), ["mine", "second"]);
});

if (Number(process.versions.node.split(".")[0]) >= 24) {
  test("M04.3 SQLite retains per-reader quarantine, restores one item, and fences stale batch claims", async t => {
    const { openStore } = await import("agentkernel-scheduler/sqlite");
    const dir = mkdtempSync(join(tmpdir(), "ak-inbox-"));
    const file = join(dir, "team.sqlite");
    let db = openStore(file, scope);
    const other = openStore(file, scope);
    t.after(() => { db.close(); other.close(); rmSync(dir, { recursive: true, force: true }); });
    const f = fixture(db);
    f.post("poison");
    f.post("healthy");
    f.post("other", "C");
    const stale = f.mark("confirm", ["poison", "healthy"], other.read().graph.revision);
    const quarantine = f.mark("quarantine", ["poison"]);
    assert.equal(f.send("B", quarantine, "isolate").outcome, "applied");
    db.close();
    db = openStore(file, scope);
    f.reopen(db);
    assert.equal(f.send("B", quarantine, "isolate").outcome, "duplicate");
    assert.deepEqual(ids(f.page()), ["healthy"]);
    assert.deepEqual(ids(f.page({ view: "quarantined" })), ["poison"]);
    const snapshot = db.read();
    assert.equal(other.apply({ schema: 2, scope, actor: "B", id: "race", fact: stale }, f.facts()).outcome, "stale");
    assert.equal(f.send("B", f.mark("confirm", ["poison", "healthy"])).outcome, "conflict");
    assert.deepEqual(db.read(), snapshot);
    f.send("B", f.mark("confirm", ["healthy"]));
    f.send("B", f.mark("restore", ["poison"]));
    assert.deepEqual(ids(f.page({ view: "unconfirmed" })), ["poison"]);
    assert.deepEqual(ids(readInbox(other.read(), f.query({}, "C"), f.facts("C"))), ["other"]);
  });
}
