import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { openNotifications, openStore, transaction } from "agentkernel-scheduler/sqlite";
import { createRoster, updateRoster } from "agentkernel-scheduler/v2";

const scope = "project-one";
const denied = { code: "denied" }, stale = { code: "stale" }, conflict = { code: "conflict" };
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-notices-"));
  const dbFile = join(dir, "host.db");
  const displays = join(dir, "display.db");
  const store = openStore(dbFile, scope);
  const clients = new Set();
  const proofs = new Map();
  const clock = { nowMs: 50 };
  const targets = { W: { instance: "W1", state: "idle",
    caps: { routes: ["queue"], lookup: true, cancel: true, dedup: false } } };
  let roster = createRoster(scope);
  let serial = 0;
  for (const actor of ["A", "B", "W"]) {
    const permissions = actor === "W" ? [{ action: "report", target: "W", generation: 1 }] :
      [{ action: "delegate", target: "W", generation: 1 }, { action: "send", target: "A", generation: 1 }];
    roster = updateRoster(roster, { kind: "join", member: { id: actor, generation: 1, instance: actor + "1",
      role: "member", visibility: "managed", permissions } }, { scope, admin: true, revision: roster.revision, nowMs: 1 });
  }
  const facts = principal => ({ principal, instance: principal === "@host" ? "@host" : principal + "1",
    authorized: true, generation: 1, policy: "local", mode: "L2", namespace: "notice-tests",
    roster, memberGeneration: 1, nowMs: clock.nowMs, capacity: 1, targets });
  const apply = (principal, fact) => store.apply({ schema: 2, scope, id: "request-" + ++serial, actor: principal, fact },
    facts(principal));
  function post(id, to = "A") {
    apply("B", { kind: "post", mail: { kind: "note", id, from: "B", to, body: "private-" + id } });
  }
  function question() {
    apply("A", { kind: "submit", task: "T", lane: "one", to: "W", input: "patch", after: [] });
    const [start] = apply("@host", { kind: "tick" }).actions;
    assert.ok(store.claim(start.id, facts("@host")));
    apply("@host", { kind: "receipt", action: start.id, evidence: "accepted" });
    const { attempt, grant } = start.intent;
    apply("W", { kind: "park", attempt, grant, open: [{ kind: "question", id: "ask", to: "A",
      body: "publish?" }], waitFor: [{ kind: "question", id: "ask" }] });
    return { task: "T", attempt, pane: "terminal", instance: "tty-1" };
  }
  function verify(reference) {
    if (proofs.has(reference)) return proofs.get(reference);
    const db = new DatabaseSync(displays, { readOnly: true });
    try {
      const row = db.prepare("SELECT row FROM displays WHERE id=?").get(reference);
      return row && JSON.parse(row.row);
    } finally { db.close(); }
  }
  function connect(name, who = "A", lookup = verify) {
    const db = new DatabaseSync(dbFile);
    const access = { device: { installation: name, generation: 1 }, permissions: ["view", "notify", "mark", "focus", "mute"],
      consent: true, connected: true, routes: [], facts: facts(who) };
    const client = openNotifications(db, scope, { batchSize: 2, intervalMs: 10,
      current: () => ({ ...access, facts: { ...access.facts, nowMs: clock.nowMs } }), verify: lookup });
    const connection = { db, access, client,
      close() { client.close(); db.close(); clients.delete(connection); } };
    clients.add(connection);
    return connection;
  }
  function deliver(action, reference, outcome = "applied", late = false) {
    const child = spawnSync(process.execPath, [fileURLToPath(new URL("./notifications-device.mjs", import.meta.url)),
      displays, reference, outcome], { input: JSON.stringify(action), timeout: 4000 });
    if (late) assert.equal(child.status, 2, child.stderr.toString());
    else assert.equal(child.signal, "SIGKILL", child.stderr.toString());
  }
  t.after(() => {
    for (const client of clients) client.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { store, apply, post, clock, connect, proofs, deliver, question };
}

const ids = client => client.view().unread.map(item => item.message);

test("M16.3 P19.U13 one recipient's read survives a restart on both devices without confirming mail", t => {
  const { store, post, connect } = fixture(t);
  post("one"); post("two"); post("other", "B");
  const desk = connect("desktop"), phone = connect("phone"), other = connect("phone", "B");
  const { unread } = desk.client.view();
  assert.equal(JSON.stringify(unread).includes("private-"), false);
  assert.deepEqual(ids(other.client), ["other"]);
  assert.throws(() => other.client.mark(unread), stale);
  assert.throws(() => phone.client.mark(unread), stale);
  assert.throws(() => desk.client.mark([unread[0], { ...unread[1], message: "other" }]), stale);
  assert.deepEqual(ids(phone.client), ["one", "two"]);
  assert.throws(() => transaction(desk.db, () => {
    desk.client.mark(unread);
    throw new Error("rollback");
  }), /rollback/);
  assert.deepEqual(ids(phone.client), ["one", "two"]);
  post("new");
  assert.equal(desk.client.mark(unread), "applied");
  assert.equal(desk.client.mark(unread), "duplicate");
  phone.close();
  assert.deepEqual(ids(connect("phone").client), ["new"]);
  assert.deepEqual(ids(other.client), ["other"]);
  assert.equal(store.read().inbox.length, 2);
  assert.ok(store.read().inbox.every(m => m.readAtMs === 50 && m.confirmedAtMs === undefined));
  assert.equal(store.read().graph.tasks.length, 0);
});

test("M16.4 muted, offline, and unconsented installations retain all unread work", t => {
  const { store, post, connect } = fixture(t);
  post("urgent");
  const a = connect("phone"), b = connect("phone"), c = connect("desktop");
  const initial = a.client.view().settings;
  const before = store.read();
  a.client.mute(initial, true);
  assert.throws(() => b.client.mute(initial, false), stale);
  assert.equal(b.client.view().settings.muted, true);
  assert.equal(b.client.take("one"), undefined);
  assert.throws(() => c.client.mute(initial, true), stale);
  b.client.mute(b.client.view().settings, false);
  b.access.connected = false;
  assert.equal(b.client.take("two"), undefined);
  b.access.connected = true;
  b.access.consent = false;
  assert.equal(b.client.take("three"), undefined);
  assert.ok(c.client.take("one"));
  assert.deepEqual(ids(b.client), ["urgent"]);
  assert.deepEqual(store.read(), before);
});

test("M16.4 priority chooses a bounded batch and a lost display reply cannot duplicate a reminder", t => {
  const { apply, post, clock, connect, deliver } = fixture(t);
  post("one"); post("two"); post("three");
  const result = apply("B", { kind: "broadcast", id: "news", freeze: "submit", priority: "urgent",
    body: "private-alert", audience: { kind: "members", members: ["A"] } });
  const urgent = result.next.broadcasts[0].recipients[0].message;
  const a = connect("phone");
  assert.throws(() => transaction(a.db, () => a.client.take("batch")), { code: "uncommitted" });
  const batch = a.client.take("batch");
  assert.deepEqual(batch.links.map(link => link.message), ["one", urgent]);
  assert.equal(JSON.stringify(batch).includes("private-"), false);
  deliver(batch, "shown");
  a.close();
  const { client } = connect("phone");
  assert.deepEqual(client.view().pending, ["batch"]);
  assert.equal(client.take("batch"), undefined);
  assert.equal(client.record("batch", "not-yet"), "unknown");
  assert.equal(client.record("batch", "shown"), "applied");
  assert.equal(client.record("batch", "shown"), "duplicate");
  assert.equal(client.take("next"), undefined);
  clock.nowMs += 10;
  const next = client.take("next");
  assert.deepEqual(next.links.map(row => row.message), ["two", "three"]);
  assert.throws(() => client.record("next", "shown"), conflict);
  clock.nowMs += 10;
  assert.equal(client.take("last"), undefined);
  assert.deepEqual(ids(client), ["one", "two", "three", urgent]);
});

test("P05.E03 P07.U11 a failed focus keeps the question unread, a confirmed focus marks only that question", t => {
  const { store, question, connect, proofs } = fixture(t);
  const route = question();
  const { client, access } = connect("phone");
  const peer = connect("desktop");
  const [unmapped] = client.view().unread;
  assert.equal(unmapped.message, "ask");
  assert.throws(() => client.focus("tap", unmapped), stale);
  access.routes = [route];
  const [link] = client.view().unread;
  assert.deepEqual(link.route, route);
  const declined = client.focus("tap", link);
  assert.equal(client.focus("tap", link), undefined);
  proofs.set("lost", { action: declined, outcome: "rejected" });
  assert.equal(client.record("tap", "lost"), "rejected");
  assert.deepEqual(ids(peer.client), ["ask"]);
  assert.equal(client.focus("tap", link), undefined);
  const chosen = client.focus("tap-again", link);
  proofs.set("seen", { action: chosen, outcome: "applied" });
  assert.equal(client.record("tap-again", "seen"), "applied");
  assert.deepEqual(ids(peer.client), []);
  assert.equal(client.record("tap-again", "seen"), "duplicate");
  assert.equal(client.focus("tap-again", link), undefined);
  assert.ok(client.focus("new-request", link));
  const state = store.read();
  assert.equal(state.graph.tasks[0].status, "waiting");
  assert.equal(state.graph.mail.length, 1);
  assert.equal(state.inbox[0].confirmedAtMs, undefined);
});

test("P07.U12 P19.U18 a stale link cannot follow a new pane, policy, installation or recipient", t => {
  const { question, connect, proofs } = fixture(t);
  const route = question();
  const { client, access } = connect("phone");
  access.routes = [route];
  const [link] = client.view().unread;
  const original = client.focus("tap", link);
  proofs.set("seen", { action: original, outcome: "applied" });
  for (const patch of [{ attempt: "other" }, { task: "another" }, { route: { ...route, instance: "tty-2" } },
    { recipient: { ...link.recipient, scope: "other" } }, { device: { ...link.device, generation: 2 } }]) {
    assert.throws(() => client.focus("new", { ...link, ...patch }), stale);
  }
  access.routes = [{ ...route, instance: "tty-2" }];
  assert.equal(client.record("tap", "seen"), "stale");
  assert.deepEqual(client.view().pending, []);
  assert.throws(() => client.focus("new", link), stale);
  access.routes = [route];
  access.facts.policy = "restricted";
  assert.throws(() => client.record("tap", "seen"), stale);
  access.facts.policy = "local";
  access.device.generation++;
  assert.throws(() => client.record("tap", "seen"), stale);
  assert.throws(() => client.focus("new", link), stale);
  access.permissions = ["view"];
  assert.throws(() => client.focus("new", link), denied);
  assert.throws(() => client.mark([link]), denied);
  assert.deepEqual(ids(client), ["ask"]);
  access.facts.authorized = false;
  assert.throws(() => client.view(), denied);
});

test("M16.4 a receipt lookup cannot transfer authority or record another device's result", t => {
  const { connect, post, proofs } = fixture(t);
  post("one");
  const primary = connect("primary", "A", key => {
    primary.access.permissions = ["view"];
    return proofs.get(key);
  });
  const batch = primary.client.take("notify");
  proofs.set("ack", { action: batch, outcome: "applied" });
  assert.throws(() => primary.client.record("notify", "ack"), denied);
  assert.deepEqual(primary.client.view().pending, ["notify"]);
  const secondary = connect("secondary");
  secondary.client.take("notify");
  assert.throws(() => secondary.client.record("notify", "ack"), conflict);
  assert.deepEqual(ids(secondary.client), ["one"]);
});

test("M16.4 only independent rejection evidence frees a device batch for another attempt", t => {
  const { post, connect, proofs, clock } = fixture(t);
  post("one");
  const { client } = connect("phone");
  const action = client.take("try");
  proofs.set("no-send", { action, outcome: "rejected" });
  clock.nowMs += 20;
  assert.equal(client.take("unproven"), undefined);
  assert.equal(client.record("try", "no-send"), "rejected");
  assert.equal(client.take("try"), undefined);
  assert.deepEqual(client.take("retry").links, action.links);
  assert.deepEqual(ids(client), ["one"]);
});

test("M16.4 a cold start restores the exact question destination and rechecks membership", t => {
  const { connect, question, store } = fixture(t);
  const route = question();
  const first = connect("phone");
  first.access.routes = [route];
  const [link] = first.client.take("button").links;
  first.close();
  const restored = connect("phone");
  restored.access.routes = [route];
  assert.deepEqual(restored.client.focus("open", link).link, link);
  const { facts } = restored.access;
  facts.roster = updateRoster(facts.roster, { kind: "leave", id: "A" }, {
    admin: true, scope, revision: facts.roster.revision, nowMs: 10,
  });
  assert.throws(() => restored.client.focus("again", link), denied);
  assert.throws(() => restored.client.mark([link]), denied);
  assert.equal(store.read().graph.tasks[0].status, "waiting");
  assert.deepEqual(store.read().inbox ?? [], []);
});

test("M16.4 an abandoned display is inspectable after restart, and only a receiver fence permits a replacement", t => {
  const { post, connect, deliver, clock, proofs } = fixture(t);
  post("old");
  const first = connect("phone");
  const original = first.client.take("first");
  first.close();
  post("arrived-later");
  clock.nowMs += 20;
  const { client, access } = connect("phone");
  assert.deepEqual(client.view().pending, ["first"]);
  access.permissions = ["view"];
  assert.throws(() => client.inspect("first"), denied);
  access.permissions = ["view", "notify"];
  const recovered = client.inspect("first");
  assert.deepEqual(recovered, original);
  assert.equal(client.take("first"), undefined);
  proofs.set("unknown", undefined);
  assert.equal(client.record("first", "unknown"), "unknown");
  assert.deepEqual(client.take("unrelated").links.map(link => link.message), ["arrived-later"]);
  deliver(recovered, "fenced", "rejected");
  deliver(recovered, "too-late", "applied", true);
  assert.equal(client.record("first", "fenced"), "rejected");
  assert.equal(client.inspect("first"), undefined);
  clock.nowMs += 10;
  assert.deepEqual(client.take("replacement").links, original.links);
});

test("P19.U18 channels may reuse a request ID but share device preferences, rate, and delivery holds", t => {
  const { post, connect, proofs, clock } = fixture(t);
  post("first");
  const a = connect("phone");
  const b = connect("phone");
  b.access.facts.namespace = "elsewhere";
  const first = a.client.take("same");
  proofs.set("shown", { action: first, outcome: "applied" });
  assert.deepEqual(b.client.view().pending, []);
  assert.equal(b.client.inspect("same"), undefined);
  assert.throws(() => b.client.record("same", "shown"), stale);
  post("second");
  assert.equal(b.client.take("same"), undefined);
  clock.nowMs += 10;
  a.client.mute(a.client.view().settings, true);
  assert.equal(b.client.view().settings.muted, true);
  assert.equal(b.client.take("same"), undefined);
  b.client.mute(b.client.view().settings, false);
  const second = b.client.take("same");
  assert.deepEqual(second.links.map(link => link.message), ["second"]);
  assert.throws(() => b.client.record("same", "shown"), conflict);
  proofs.set("refused", { action: second, outcome: "rejected" });
  assert.equal(b.client.record("same", "refused"), "rejected");
  clock.nowMs += 10;
  assert.deepEqual(a.client.take("retry").links.map(l => l.message), ["second"]);
  assert.equal(a.client.record("same", "shown"), "applied");
});

test("P19.U18 recheck the connection after looking up a receipt", t => {
  const { post, connect, proofs } = fixture(t);
  post("status");
  const device = connect("phone", "A", reference => {
    device.access.facts.namespace = "other";
    return proofs.get(reference);
  });
  const action = device.client.take("display");
  proofs.set("seen", { action, outcome: "applied" });
  assert.throws(() => device.client.record("display", "seen"), stale);
  assert.deepEqual(device.client.view().pending, []);
  device.access.facts.namespace = "notice-tests";
  assert.deepEqual(device.client.inspect("display"), action);
});

test("P07.U11 a verified focus for a replaced pane settles once but never consumes the question", t => {
  const { question, connect, deliver } = fixture(t);
  const old = question();
  const before = connect("phone");
  before.access.routes = [old];
  const [link] = before.client.view().unread;
  const action = before.client.focus("open", link);
  deliver(action, "seen-on-old-pane");
  before.close();
  const next = connect("phone");
  next.access.routes = [{ ...old, instance: "tty-2" }];
  assert.throws(() => next.client.inspect("open"), stale);
  assert.equal(next.client.record("open", "seen-on-old-pane"), "stale");
  assert.deepEqual(next.client.view().pending, []);
  assert.equal(next.client.inspect("open"), undefined);
  next.close();
  const restored = connect("phone");
  restored.access.routes = [old];
  assert.equal(restored.client.record("open", "seen-on-old-pane"), "duplicate");
  assert.deepEqual(ids(restored.client), ["ask"]);
  assert.equal(restored.client.focus("open", link), undefined);
});
