import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openProjection, openStore } from "agentkernel-scheduler/sqlite";

const scope = "review";
const host = "@host";
const facts = (principal = host) => ({
  mode: "L2", generation: 1, principal, instance: principal, policy: "v1", authorized: true,
  namespace: "review", capacity: 2, nowMs: 100,
  targets: { worker: { state: "idle", instance: "worker",
    caps: { routes: [], lookup: true, dedup: false, cancel: true } } },
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-projection-"));
  const file = join(dir, "state.db");
  const db = new DatabaseSync(file);
  const store = openStore(db, scope);
  const projection = openProjection(db, scope);
  const readers = [];
  t.after(() => {
    for (const connection of readers) connection.close();
    store.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const mark = () => ({ scope, generation: 1, revision: store.read().graph.revision });
  const snapshot = () => db.prepare("SELECT data FROM agentkernel_v2 WHERE scope=?").get(scope).data;
  const apply = (id, fact, actor = host) => store.apply({ scope, schema: 2, id, actor, fact }, facts(actor));
  const submit = task => apply(task, { kind: "submit", task, to: "worker",
    lane: task, input: "private prompt", after: [] }, "user");
  function reopen(readOnly = false) {
    const connection = new DatabaseSync(file, { readOnly });
    readers.push(connection);
    return openProjection(connection, scope);
  }
  return { db, mark, snapshot, apply, submit, store, projection, reopen };
}

test("M07.3 replay of a multi-action commit and a claim is read-only, redacted and restartable", t => {
  const f = fixture(t);
  const initial = f.mark();
  assert.equal(f.projection.sync(initial).kind, "snapshot");
  f.submit("left");
  f.submit("right");
  const tick = f.apply("both", { kind: "tick" });
  assert.equal(tick.actions.length, 2);
  const [action] = tick.actions;
  assert.equal(f.store.claim(action.id, facts()).state, "inflight");
  const head = f.mark();
  const before = f.snapshot();
  const observer = f.reopen(true);
  assert.deepEqual(observer.read(head), { kind: "behind", revision: initial.revision });
  const replay = observer.replay(head);
  assert.equal(replay.kind, "replay");
  assert.deepEqual(replay.frames.map(frame => frame.counts.grants), [0, 0, 2, 2]);
  assert.equal(replay.view.revision, head.revision);
  assert.equal(replay.view.counts.inflight, 1);
  assert.equal(replay.view.counts.ready, 1);
  assert.equal(replay.view.counts.receipts, 3);
  assert.equal(replay.frames[2].previous, 2);
  assert.equal(replay.frames[3].previous, tick.next.graph.revision);
  assert.doesNotMatch(JSON.stringify(replay), /private prompt|worker|left|right|@host/);
  assert.deepEqual(observer.replay(head), replay);
  assert.equal(observer.read(head).kind, "behind");
  const writer = f.reopen();
  assert.deepEqual(writer.sync(head), replay);
  const changes = () => f.db.prepare("SELECT total_changes() AS n").get().n;
  const n = changes();
  assert.deepEqual(f.projection.sync(head), { kind: "current", view: replay.view });
  assert.equal(changes(), n);
  assert.deepEqual(f.reopen(true).read(head), { kind: "current", view: replay.view });
  assert.equal(f.snapshot(), before);
  assert.equal(f.store.claim(action.id, facts()), undefined);
});

test("F09 an omitted or damaged change rebuilds from the committed authority without executing work", t => {
  const f = fixture(t);
  f.projection.sync(f.mark());
  for (const damage of [
    "DELETE FROM agentkernel_projection_changes WHERE scope=? AND revision=?",
    "UPDATE agentkernel_projection_changes SET data='[]' WHERE scope=? AND revision=?",
  ]) {
    const first = f.mark().revision;
    f.submit("item-" + first);
    f.submit("item-" + (first + 1));
    f.submit("item-" + (first + 2));
    assert.equal(f.db.prepare(damage).run(scope, first + 2).changes, 1);
    const mark = f.mark();
    const before = f.snapshot();
    const preview = f.reopen(true).replay(mark);
    assert.equal(preview.kind, "snapshot");
    assert.equal(preview.reason, "gap");
    assert.equal(preview.view.counts.tasks, first + 3);
    assert.equal(f.projection.read(mark).revision, first);
    assert.deepEqual(f.projection.sync(mark), preview);
    assert.equal(f.reopen(true).read(mark).kind, "current");
    assert.equal(f.snapshot(), before);
    assert.deepEqual(f.store.read().graph.attempts, []);
  }
});

test("M07.5 stale writers and changes to generation or scope cannot advance or rewind a cursor", t => {
  const f = fixture(t);
  const old = f.mark();
  f.projection.sync(old);
  f.submit("X");
  const mark = f.mark();
  const writer = f.reopen();
  assert.equal(writer.sync(mark).kind, "replay");
  for (const [watermark, reason] of [
    [old, "stale"], [{ ...mark, scope: "elsewhere" }, "scope"],
    [{ ...mark, generation: 2 }, "generation"], [{ ...mark, revision: 9 }, "regressed"],
    [null, "unverified"],
  ]) {
    assert.deepEqual(f.projection.sync(watermark), { kind: "blocked", reason });
    assert.deepEqual(writer.read(watermark), { kind: "blocked", reason });
    assert.equal(writer.read(mark).kind, "current");
  }
  f.db.prepare("DELETE FROM agentkernel_v2 WHERE scope=?").run(scope);
  assert.deepEqual(writer.replay(mark), { kind: "blocked", reason: "missing" });
  assert.deepEqual(writer.sync(mark), { kind: "blocked", reason: "missing" });
});

test("F10 a restored older database cannot replace the newer projection, even with an older supplied cursor", t => {
  const f = fixture(t);
  const old = f.mark();
  const data = f.snapshot();
  f.projection.sync(old);
  f.submit("X");
  const mark = f.mark();
  f.projection.sync(mark);
  f.db.prepare("UPDATE agentkernel_v2 SET revision=?, data=? WHERE scope=?").run(old.revision, data, scope);
  for (const supplied of [mark, old]) {
    assert.deepEqual(f.projection.sync(supplied), { kind: "blocked", reason: "regressed" });
    assert.equal(f.projection.replay(supplied).kind, "blocked");
  }
  const state = JSON.parse(data);
  state.domain.generation = 2;
  f.db.prepare("UPDATE agentkernel_v2 SET data=? WHERE scope=?").run(JSON.stringify(state), scope);
  assert.deepEqual(f.projection.sync({ ...old, generation: 2 }), { kind: "blocked", reason: "generation" });
});

test("F03 rollback, a stale sync and a failed checkpoint never leave half a projection", t => {
  const f = fixture(t);
  const mark = f.mark();
  f.projection.sync(mark);
  f.db.exec("BEGIN IMMEDIATE");
  f.submit("draft");
  assert.throws(() => f.projection.sync(f.mark()));
  assert.equal(f.reopen(true).read(mark).kind, "current");
  f.db.exec("ROLLBACK");
  assert.equal(f.projection.replay(mark).kind, "current");
  f.submit("actual");
  f.db.exec(`CREATE TRIGGER abort_sync BEFORE UPDATE ON agentkernel_projection
    BEGIN SELECT RAISE(ABORT, 'bad checkpoint'); END`);
  assert.throws(() => f.projection.sync(f.mark()), /bad checkpoint/);
  assert.equal(f.reopen(true).read(f.mark()).kind, "behind");
  f.db.exec("DROP TRIGGER abort_sync");
  const recovered = f.projection.sync(f.mark());
  assert.equal(recovered.kind, "replay");
  assert.equal(recovered.frames.length, 1);
  assert.equal(recovered.view.counts.tasks, 1);
});

test("M18 diagnostics do not consume mail, answer gates or reconcile an uncertain grant", t => {
  const f = fixture(t);
  f.submit("work");
  f.submit("review");
  f.apply("gate", { kind: "gate", id: "question", task: "review", epoch: 0, to: "reader" }, "user");
  f.apply("message", { kind: "post", mail: {
    kind: "note", id: "memo", from: "user", to: "reader", body: "private note",
  } }, "user");
  const initial = f.projection.sync(f.mark());
  assert.equal(initial.view.counts.openGates, 1);
  assert.equal(initial.view.counts.pendingMail, 1);
  const [start] = f.apply("run", { kind: "tick" }).actions;
  assert.equal(f.store.claim(start.id, facts()).state, "inflight");
  const recovered = f.store.recover(facts());
  const result = f.reopen(true).replay(f.mark());
  assert.equal(result.kind, "replay");
  assert.equal(result.view.counts.unknown, 1);
  assert.equal(result.view.counts.uncertain, 1);
  assert.equal(result.view.counts.grants, 1);
  assert.equal(result.view.counts.openGates, 1);
  assert.equal(result.view.counts.pendingMail, 1);
  assert.doesNotMatch(JSON.stringify(result), /private note|private prompt|reader|question/);
  assert.deepEqual(f.store.read(), recovered);
  assert.deepEqual(f.projection.sync(f.mark()), result);
  assert.deepEqual(f.store.read(), recovered);
});
