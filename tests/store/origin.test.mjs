import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { transaction } from "agentkernel-scheduler/sqlite";
import { createDomain, decide } from "agentkernel-scheduler/v2";

function apply(state, actor, fact) {
  const caps = { routes: ["queue"], cancel: true, lookup: false, dedup: false };
  return decide(state, { schema: 2, id: fact.kind, scope: "s", actor, fact }, {
    mode: "L2", namespace: "origin", generation: 1, policy: "default", nowMs: 0, capacity: 1,
    principal: actor, instance: actor, authorized: true,
    targets: { worker: { instance: "worker", state: "idle", caps },
      owner: { instance: "owner", state: "busy", caps } },
  });
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-origin-"));
  const path = join(dir, "host.db");
  const log = join(dir, "received");
  writeFileSync(log, "");
  const db = new DatabaseSync(path);
  const observer = new DatabaseSync(path);
  t.after(() => {
    observer.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(`
    PRAGMA journal_mode=DELETE;
    PRAGMA synchronous=FULL;
    CREATE TABLE scopes (scope TEXT PRIMARY KEY, snapshot TEXT NOT NULL) STRICT;
    CREATE TABLE host (id TEXT PRIMARY KEY) STRICT;
  `);
  const queued = apply(createDomain("s"), "owner", {
    kind: "submit", task: "T", lane: "L", to: "worker", input: "review", after: [],
  });
  const start = apply(queued.next, "@host", { kind: "tick" });
  const [dispatch] = start.actions;
  const initial = apply(start.next, "@host", {
    kind: "receipt", action: dispatch.id, evidence: "accepted",
  }).next;
  db.prepare("INSERT INTO scopes VALUES ('s', ?)").run(JSON.stringify(initial));
  const read = connection => JSON.parse(connection.prepare("SELECT snapshot FROM scopes").get().snapshot);
  const { attempt, grant } = dispatch.intent;
  const complete = state => apply(state, "worker", {
    kind: "report", attempt, grant, outcome: "succeeded", result: "approved",
  });
  function settle() {
    const result = complete(read(db));
    db.prepare("UPDATE scopes SET snapshot = ? WHERE scope = 's'").run(JSON.stringify(result.next));
    return result.actions[0].id;
  }
  function consume(effect) {
    const state = read(observer);
    const action = state.graph.pending.find(a => a.id === effect && a.state === "ready");
    if (!action) return;
    const old = JSON.stringify(state);
    action.state = "inflight";
    const claim = observer.prepare("UPDATE scopes SET snapshot = ? WHERE scope = 's' AND snapshot = ?");
    if (claim.run(JSON.stringify(state), old).changes === 1) {
      assert.equal(observer.isTransaction, false);
      appendFileSync(log, JSON.stringify([effect, action.intent.kind, action.intent.target]) + "\n");
    }
  }
  return { db, initial, complete, settle, consume, read: () => read(observer), log: () => readFileSync(log, "utf8") };
}

test("G1R legacy C BEGIN IMMEDIATE cannot participate in an outer transaction", t => {
  const { db, initial, read } = fixture(t);
  db.exec("BEGIN IMMEDIATE");
  assert.throws(() => db.exec("BEGIN IMMEDIATE"), { code: "ERR_SQLITE_ERROR" });
  assert.equal(db.isTransaction, true);
  db.exec("ROLLBACK");
  assert.deepEqual(read(), initial);
});

for (const end of ["commit", "rollback", "write failure"]) {
  test("G1R C with the A/B savepoint rule and outer " + end, t => {
    const { db, initial, complete, settle, consume, read, log } = fixture(t);
    const memory = complete(initial);
    assert.deepEqual(memory.actions.map(a => [a.intent.kind, a.intent.target]), [["deliver", "owner"]]);
    db.exec("BEGIN IMMEDIATE");
    const effect = transaction(db, settle);
    assert.equal(effect, memory.actions[0].id);
    assert.equal(db.isTransaction, true);
    assert.deepEqual(read(), initial);
    consume(effect);
    assert.equal(log(), "");
    if (end === "write failure") {
      db.exec("INSERT INTO host VALUES ('outer')");
      assert.throws(() => db.exec("INSERT OR ROLLBACK INTO host VALUES ('outer')"), /UNIQUE constraint/);
    } else {
      db.exec(end);
    }
    assert.equal(db.isTransaction, false);
    const state = read();
    assert.deepEqual(state, end === "commit" ? memory.next : initial);
    assert.equal(state.graph.tasks[0].status, end === "commit" ? "succeeded" : "active");
    consume(effect);
    consume(effect);
    const expected = end === "commit" ? JSON.stringify([effect, "deliver", "owner"]) + "\n" : "";
    assert.equal(log(), expected);
    t.diagnostic(JSON.stringify({ end, status: state.graph.tasks[0].status, received: log() }));
  });
}

test("G1R an inner exception preserves the caller's write and the original error", t => {
  const { db, initial, settle, read } = fixture(t);
  const failure = new Error("after report");
  db.exec("BEGIN IMMEDIATE; INSERT INTO host VALUES ('outer')");
  assert.throws(() => transaction(db, () => {
    transaction(db, settle);
    throw failure;
  }), error => error === failure);
  db.exec("COMMIT");
  assert.equal(db.prepare("SELECT id FROM host").get().id, "outer");
  assert.deepEqual(read(), initial);
});

test("G1R SQLite rolling back the entire transaction does not mask the failed write", t => {
  const { db, initial, settle, read } = fixture(t);
  db.exec(`CREATE TEMP TRIGGER reject_report BEFORE UPDATE ON scopes
    BEGIN SELECT RAISE(ROLLBACK, 'report write rejected'); END;
    BEGIN IMMEDIATE;`);
  assert.throws(() => transaction(db, settle), /report write rejected/);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(read(), initial);
});

test("G1R a failed outer commit leaves the database usable", t => {
  const { db, initial, settle, read } = fixture(t);
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE receipt (id TEXT REFERENCES host(id) DEFERRABLE INITIALLY DEFERRED);`);
  assert.throws(() => transaction(db, () => {
    settle();
    db.exec("INSERT INTO receipt VALUES ('missing')");
  }), /FOREIGN KEY constraint/);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(read(), initial);
  assert.equal(transaction(db, () => db.isTransaction), true);
  assert.equal(db.isTransaction, false);
});

test("G1R async callbacks never start and returned promises cannot commit", t => {
  const { db, initial, settle, read } = fixture(t);
  let entered = false;
  assert.throws(() => transaction(db, async () => { entered = true; }), TypeError);
  assert.equal(entered, false);
  assert.throws(() => transaction(db, () => {
    settle();
    return Promise.resolve(1);
  }), TypeError);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(read(), initial);
});
