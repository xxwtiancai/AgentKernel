import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openStore, openProjection, backupStore, migrateStore } from "agentkernel-scheduler/sqlite";

const scope = "build";
const host = "@host";
const facts = (generation, principal = host) => ({
  generation, principal, mode: "L2", authorized: true, policy: "v1", namespace: "editor",
  instance: principal, nowMs: 1, capacity: 1,
  targets: { W: { instance: "W", state: "idle", caps: { routes: [], dedup: false, lookup: true, cancel: true } } },
});
const submit = (name = "A") => ({ schema: 2, scope, actor: "owner", id: name,
  fact: { kind: "submit", task: name, input: "review", lane: "one", to: "W", after: [] } });
const event = (id, fact, actor = host) => ({ schema: 2, scope, actor, id, fact });
const transfer = generation => ({ ...facts(generation), writersFenced: true });

function fixture(t, pool) {
  const dir = mkdtempSync(join(tmpdir(), "ak-cutover-"));
  const open = (name = "source.db") => {
    const db = new DatabaseSync(join(dir, name));
    connections.push(db);
    db.exec("PRAGMA busy_timeout=5000");
    return db;
  };
  const connections = [];
  t.after(() => {
    for (const db of connections) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const db = open();
  const store = openStore(db, scope, { pool });
  const initial = store.apply(submit(), facts(1, "owner"));
  const [dispatch] = store.apply(event("start", { kind: "tick" }), facts(1)).actions;
  return { db, store, open, initial, dispatch };
}

test("F10 upgrading and rolling back the current domain advances authority and fences stale handles", t => {
  const { db, store, open, initial, dispatch } = fixture(t);
  const prior = store.read();
  const peer = openStore(open(), scope);
  const { watermark } = backupStore(db, scope, facts(1));
  const command = { kind: "upgrade", id: "up", expected: watermark };
  const upgraded = migrateStore(db, command, transfer(1));
  assert.equal(upgraded.generation, 2);
  assert.equal(upgraded.revision, prior.graph.revision + 1);
  assert.deepEqual(migrateStore(db, command, transfer(1)), upgraded);
  assert.throws(() => migrateStore(db, { ...command, kind: "rollback" }, transfer(1)), { code: "conflict" });
  assert.throws(() => peer.claim(dispatch.id, facts(1)));
  assert.throws(() => openStore(open(), scope));
  assert.throws(() => openStore(open(), scope, { watermark }));
  const current = openStore(open(), scope, { watermark: upgraded });
  assert.deepEqual(current.read().graph.pending, prior.graph.pending);
  assert.deepEqual(current.read().receipts, prior.receipts);
  assert.equal(current.claim(dispatch.id, facts(1)), undefined);
  assert.equal(current.apply(submit(), facts(2, "owner")).decisionId, initial.decisionId);
  assert.equal(current.apply(submit("B"), facts(2, "owner")).outcome, "applied");
  const mark = backupStore(db, scope, facts(2)).watermark;
  const restored = migrateStore(db, { kind: "rollback", id: "down", expected: mark }, transfer(2));
  assert.equal(restored.generation, 3);
  assert.throws(() => current.read());
  assert.throws(() => peer.claim(dispatch.id, facts(3)));
  assert.throws(() => store.apply(submit("C"), facts(3, "owner")));
  const previous = openStore(open(), scope);
  assert.deepEqual(previous.read().graph.tasks.map(task => task.id), ["A", "B"]);
  assert.equal(previous.claim(dispatch.id, facts(3)).state, "inflight");
  assert.equal(previous.claim(dispatch.id, facts(3)), undefined);
});

test("F10 rollback retains the pool binding, unknown actions, active grants and late report keys", t => {
  const pool = { id: "one", capacity: 1 };
  const { db, store, open, dispatch } = fixture(t, pool);
  const { attempt, grant } = store.claim(dispatch.id, facts(1)).intent;
  store.apply(event("ack", { kind: "receipt", action: dispatch.id, evidence: "accepted" }), facts(1));
  const [stop] = store.apply(event("halt", { kind: "stop", task: "A", epoch: 0 }, "owner"), facts(1, "owner")).actions;
  store.claim(stop.id, facts(1));
  store.recover(facts(1));
  const before = backupStore(db, scope, facts(1));
  const late = event("late", { kind: "report", attempt, grant, outcome: "succeeded", result: "late" }, "W");
  assert.equal(store.apply(late, facts(1, "W")).outcome, "stale");
  assert.throws(() => migrateStore(db, { kind: "upgrade", id: "up", expected: before.watermark }, transfer(1)),
    { code: "conflict" });
  const { watermark } = backupStore(db, scope, facts(1));
  assert.equal(watermark.revision, before.watermark.revision);
  const mark = migrateStore(db, { kind: "upgrade", id: "up", expected: watermark }, transfer(1));
  assert.throws(() => openStore(open(), scope, { watermark: mark }));
  const next = openStore(open(), scope, { pool, watermark: mark });
  assert.equal(next.unresolved(facts(2))[0].action, stop.id);
  assert.equal(next.claim(stop.id, facts(2)), undefined);
  migrateStore(db, { kind: "rollback", id: "back", expected: mark }, transfer(2));
  const rolled = openStore(open(), scope, { pool });
  assert.equal(rolled.read().graph.attempts[0].grant, grant);
  assert.deepEqual(rolled.history(facts(3)).map(r => r.event), [late]);
  assert.equal(rolled.apply({ ...late, fact: { ...late.fact, result: "other" } }, facts(3, "W")).outcome, "conflict");
  assert.equal(db.prepare("SELECT occupied FROM agentkernel_pools WHERE id='one'").get().occupied, 1);
});

test("F10 damaged or stale images never overwrite committed work and exact restoration is idempotent", t => {
  const { db, open, store, dispatch } = fixture(t);
  const { watermark, image } = backupStore(db, scope, facts(1));
  const target = open("restore.db");
  const restore = { kind: "restore", id: "restore", expected: watermark, image };
  assert.throws(() => migrateStore(target, { ...restore, image: image + " " }, transfer(1)));
  assert.throws(() => migrateStore(db, restore, transfer(1)));
  assert.throws(() => migrateStore(target, restore, facts(1)));
  assert.equal(store.claim(dispatch.id, facts(1)).state, "inflight");
  const advanced = backupStore(db, scope, facts(1));
  assert.throws(() => migrateStore(target, { ...restore, expected: advanced.watermark }, transfer(1)), { code: "conflict" });
  const latest = { ...restore, expected: advanced.watermark, image: advanced.image };
  const mark = migrateStore(target, latest, transfer(1));
  assert.deepEqual(migrateStore(target, latest, transfer(1)), mark);
  const recovered = openStore(target, scope, { watermark: mark });
  assert.equal(recovered.claim(dispatch.id, facts(2)), undefined);
  assert.equal(recovered.recover(facts(2)).graph.tasks[0].status, "uncertain");
  assert.throws(() => openStore(open("restore.db"), scope, { watermark: mark }), { code: "conflict" });
});

test("F10 invalid authority, stale watermarks and interrupted conversion preserve the original snapshot", t => {
  const { db, store, dispatch } = fixture(t);
  const before = backupStore(db, scope, facts(1));
  const command = { kind: "upgrade", id: "up", expected: before.watermark };
  for (const change of [
    { authorized: false }, { writersFenced: false }, { principal: "owner" }, { generation: 4 }, { mode: "L3" },
  ]) assert.throws(() => migrateStore(db, command, { ...transfer(1), ...change }));
  db.exec("BEGIN IMMEDIATE");
  assert.throws(() => migrateStore(db, command, transfer(1)));
  assert.equal(db.isTransaction, true);
  db.exec("ROLLBACK");
  db.exec(`CREATE TEMP TRIGGER interrupt_migration AFTER UPDATE ON agentkernel_v2
    BEGIN SELECT RAISE(ABORT, 'cutover failure'); END`);
  assert.throws(() => migrateStore(db, command, transfer(1)), /cutover failure/);
  assert.deepEqual(backupStore(db, scope, facts(1)), before);
  db.exec("DROP TRIGGER interrupt_migration");
  assert.equal(store.claim(dispatch.id, facts(1)).state, "inflight");
  assert.throws(() => migrateStore(db, command, transfer(1)), { code: "conflict" });
});

test("F10 refuse unknown obligations before a rollback can discard them", t => {
  const { db } = fixture(t);
  const { watermark } = backupStore(db, scope, facts(1));
  const upgraded = migrateStore(db, { kind: "upgrade", id: "up", expected: watermark }, transfer(1));
  db.prepare(`UPDATE agentkernel_v2 SET data=json_set(data, '$.domain.graph.pending[0].intent.kind', 'future')
    WHERE scope=?`).run(scope);
  assert.throws(() => backupStore(db, scope, facts(2)));
  assert.throws(() => migrateStore(db, { kind: "rollback", id: "back", expected: upgraded }, transfer(2)));
  assert.equal(db.prepare("SELECT json_extract(data, '$.domain.graph.pending[0].intent.kind') AS kind FROM agentkernel_v2")
    .get().kind, "future");
});

test("F10 a cutover keeps pending work visible only at the new projection generation", t => {
  const { db } = fixture(t);
  const view = openProjection(db, scope);
  const { watermark } = backupStore(db, scope, facts(1));
  assert.equal(view.sync(watermark).view.counts.ready, 1);
  const current = migrateStore(db, { kind: "upgrade", id: "up", expected: watermark }, transfer(1));
  assert.equal(view.read(watermark).kind, "blocked");
  assert.equal(view.sync(current).view.counts.ready, 1);
  const previous = migrateStore(db, { kind: "rollback", id: "down", expected: current }, transfer(2));
  assert.equal(view.replay(current).kind, "blocked");
  assert.equal(view.sync(previous).view.counts.ready, 1);
});

function currentWriter(t) {
  const { db, open, dispatch } = fixture(t);
  const { watermark } = backupStore(db, scope, facts(1));
  const current = migrateStore(db, { kind: "upgrade", id: "cutover", expected: watermark }, transfer(1));
  const other = open();
  const row = () => ({ ...other.prepare("SELECT revision, data FROM agentkernel_v2 WHERE scope=?").get(scope) });
  const install = snapshot => {
    assert.equal(other.prepare("UPDATE agentkernel_v2 SET revision=?, data=? WHERE scope=?")
      .run(snapshot.revision, snapshot.data, scope).changes, 1);
  };
  return { db, open, current, writer: openStore(db, scope, { watermark: current }), action: dispatch.id, row, install };
}

test("F10 a live writer rejects a same-generation rollback and a changed same-revision snapshot", t => {
  const f = currentWriter(t);
  const before = f.row();
  assert.equal(f.writer.claim(f.action, facts(2)).state, "inflight");
  const committed = f.row();
  const changed = JSON.parse(committed.data);
  changed.domain.graph.pending[0].state = "ready";
  for (const replacement of [before, { ...committed, data: JSON.stringify(changed) }]) {
    f.install(replacement);
    assert.throws(() => f.writer.claim(f.action, facts(2)), { code: "conflict" });
    assert.throws(() => f.writer.apply(submit("unexpected"), facts(2, "owner")), { code: "conflict" });
    assert.throws(() => f.writer.recover(facts(2)), { code: "conflict" });
    assert.deepEqual(f.row(), replacement);
  }
  f.install(committed);
  assert.equal(f.writer.claim(f.action, facts(2)), undefined);
});

test("F16 a peer claim and rewind between reads requires fresh independent evidence", t => {
  const f = currentWriter(t);
  const old = f.row();
  let trusted = f.current;
  const peer = openStore(f.open(), scope, { watermark: f.current, getWatermark: () => trusted });
  assert.equal(f.writer.claim(f.action, facts(2)).state, "inflight");
  const committed = f.row();
  trusted = backupStore(f.db, scope, facts(2)).watermark;
  f.install(old);
  assert.throws(() => peer.claim(f.action, facts(2)), { code: "conflict" });
  assert.throws(() => peer.apply(submit("unexpected"), facts(2, "owner")), { code: "conflict" });
  assert.throws(() => peer.recover(facts(2)), { code: "conflict" });
  assert.deepEqual(f.row(), old);
  f.install(committed);
  assert.equal(peer.claim(f.action, facts(2)), undefined);
  trusted = undefined;
  assert.throws(() => peer.recover(facts(2)));
  trusted = backupStore(f.db, scope, facts(2)).watermark;
  assert.equal(peer.recover(facts(2)).graph.tasks[0].status, "uncertain");
});

test("F16 host savepoints follow the outer transaction on a migrated live handle", t => {
  const { db, writer, row, action } = currentWriter(t);
  const initial = row();
  db.exec("BEGIN IMMEDIATE");
  for (const name of ["B", "C"]) assert.equal(writer.apply(submit(name), facts(2, "owner")).outcome, "applied");
  assert.deepEqual(row(), initial);
  db.exec("ROLLBACK");
  assert.deepEqual(row(), initial);
  db.exec("BEGIN IMMEDIATE");
  assert.equal(writer.apply(submit("D"), facts(2, "owner")).outcome, "applied");
  db.exec("COMMIT");
  assert.deepEqual(writer.read().graph.tasks.map(task => task.id), ["A", "D"]);
  assert.equal(writer.claim(action, facts(2)).state, "inflight");
});

test("F16 rolling back a late report alone invalidates the writer even at the same revision", t => {
  const { writer, open, action } = currentWriter(t);
  const { attempt, grant } = writer.claim(action, facts(2)).intent;
  writer.apply(event("ack", { kind: "receipt", action, evidence: "accepted" }), facts(2));
  writer.apply(event("stop", { kind: "stop", task: "A", epoch: 0 }, "owner"), facts(2, "owner"));
  const revision = writer.read().graph.revision;
  const late = event("late", { kind: "report", attempt, grant, outcome: "succeeded", result: "after stop" }, "W");
  assert.equal(writer.apply(late, facts(2, "W")).outcome, "stale");
  assert.equal(writer.read().graph.revision, revision);
  assert.equal(writer.history(facts(2)).length, 1);
  const peer = open();
  assert.equal(peer.prepare("DELETE FROM agentkernel_late WHERE scope=?").run(scope).changes, 1);
  assert.throws(() => writer.apply(late, facts(2, "W")), { code: "conflict" });
  assert.equal(peer.prepare("SELECT count(*) AS n FROM agentkernel_late WHERE scope=?").get(scope).n, 0);
});
