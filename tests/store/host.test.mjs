import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openStore } from "agentkernel-scheduler/sqlite";

const scope = "project";
const host = "@host";
const caps = { routes: ["queue"], lookup: true, dedup: false, cancel: true };
const targets = Object.fromEntries(["A", "B", "W"].map(id => [id, { state: "idle", instance: id, caps }]));
const facts = (principal = host, changes = {}) => ({
  principal, instance: principal, authorized: true, mode: "L2", generation: 1, policy: "default",
  namespace: "sqlite", capacity: 1, nowMs: 10, targets, ...changes,
});
const event = (id, actor, fact) => ({ schema: 2, scope, actor, id, fact });
const submit = task => event("submit-" + task, "A", { kind: "submit", to: "W", task, lane: task, after: [], input: "patch" });
const tick = id => event(id, host, { kind: "tick" });
const receipt = (action, evidence) => event(evidence + action.id, host, { kind: "receipt", action: action.id, evidence });
const report = ({ attempt, grant }, result) => event("report-" + result, "W",
  { kind: "report", attempt, grant, outcome: "succeeded", result });
const release = ({ grant }) => event("release-" + grant, host, { kind: "release", grant });
const apply = (store, command) => store.apply(command, facts(command.actor));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "agentkernel-host-"));
  const path = join(dir, "jobs.sqlite");
  const log = join(dir, "effects.jsonl");
  const stores = new Set();
  function open(source = path) {
    const store = openStore(source, scope);
    stores.add(store);
    return store;
  }
  function close(store) {
    store.close();
    stores.delete(store);
  }
  function reopen(store) {
    close(store);
    return open();
  }
  function execute(store, action) {
    const claimed = store.claim(action.id, facts());
    assert.equal(claimed?.state, "inflight");
    assert.deepEqual(claimed.intent, action.intent);
    appendFileSync(log, JSON.stringify(claimed.intent) + "\n");
    return claimed;
  }
  function accept(store, action) {
    execute(store, action);
    assert.equal(apply(store, receipt(action, "accepted")).outcome, "applied");
    return action.intent;
  }
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { path, open, close, reopen, execute, accept,
    effects: () => readFileSync(log, "utf8").trim().split("\n").map(JSON.parse) };
}

test("G1R an outer rollback undoes the decision and receipt, only a real commit can authorize an effect", t => {
  const f = fixture(t);
  const db = new DatabaseSync(f.path);
  try {
    const store = f.open(db);
    const reader = f.open();
    apply(store, submit("T"));
    const initial = reader.read();
    db.exec("BEGIN IMMEDIATE");
    const [cancelled] = apply(store, tick("run")).actions;
    assert.equal(db.isTransaction, true);
    assert.throws(() => store.claim(cancelled.id, facts()));
    assert.deepEqual(reader.read(), initial);
    db.exec("ROLLBACK");
    assert.deepEqual(store.read(), initial);
    assert.equal(reader.claim(cancelled.id, facts()), undefined);
    db.exec("BEGIN IMMEDIATE");
    const [ready] = apply(store, tick("run")).actions;
    assert.equal(ready.id, cancelled.id);
    assert.throws(() => store.claim(ready.id, facts()));
    db.exec("COMMIT");
    f.execute(reader, ready);
    assert.equal(store.claim(ready.id, facts()), undefined);
    assert.deepEqual(f.effects().map(a => [a.kind, a.task]), [["start", "T"]]);
    f.close(store);
    assert.equal(db.prepare("SELECT 1 AS live").get().live, 1);
  } finally {
    db.close();
  }
});

test("G1R duplicate receipts survive reopen and a conflicting payload cannot change the domain", t => {
  const f = fixture(t);
  const first = f.open();
  const request = submit("T");
  const original = apply(first, request);
  const restored = f.reopen(first);
  const before = restored.read();
  const replay = apply(restored, { ...request, fact: { input: "patch", after: [], task: "T", kind: "submit", lane: "T", to: "W" } });
  assert.equal(replay.outcome, "duplicate");
  assert.equal(replay.decisionId, original.decisionId);
  assert.deepEqual(replay.actions, []);
  const conflict = apply(restored, { ...request, fact: { ...request.fact, input: "different" } });
  assert.equal(conflict.outcome, "conflict");
  assert.deepEqual(conflict.actions, []);
  assert.throws(() => restored.apply(request, facts("A", { authorized: false })));
  assert.deepEqual(restored.read(), before);
});

test("F01 both connections see one reservation and a stale writer cannot claim a second slot", t => {
  const f = fixture(t);
  const a = f.open();
  const b = f.open();
  apply(a, submit("T1"));
  apply(a, submit("T2"));
  const revision = b.read().graph.revision;
  const [start] = a.apply(tick("a"), facts(), revision).actions;
  assert.throws(() => b.apply(tick("b"), facts(), revision));
  assert.deepEqual(apply(b, tick("b")).actions, []);
  assert.equal(b.claim(start.id, facts(host, { authorized: false })), undefined);
  f.execute(a, start);
  assert.equal(b.claim(start.id, facts()), undefined);
  assert.deepEqual(b.read().graph.attempts.map(a => [a.task, a.grant]), [["T1", start.intent.grant]]);
  assert.deepEqual(f.effects().map(a => a.task), ["T1"]);
});

test("R08 an unclaimed start loses authority on handoff but keeps its attempt and slot", t => {
  const f = fixture(t);
  const a = f.open();
  apply(a, submit("T"));
  const [old] = apply(a, tick("start")).actions;
  const [replacement] = apply(a, event("move", "A", { kind: "handoff", task: "T", epoch: 0, to: "B" })).actions;
  const b = f.reopen(a);
  assert.equal(b.claim(old.id, facts()), undefined);
  assert.notEqual(replacement.id, old.id);
  assert.equal(replacement.guard.epoch, 1);
  assert.deepEqual(replacement.intent, old.intent);
  assert.equal(b.claim(replacement.id, facts(host, {
    targets: { ...targets, W: { ...targets.W, instance: "new-machine" } },
  })), undefined);
  f.execute(b, replacement);
  assert.deepEqual(f.effects().map(a => a.task), ["T"]);
});

test("R10 response loss and restart preserve the original operation until inspection", t => {
  const f = fixture(t);
  const a = f.open();
  apply(a, submit("T"));
  const [start] = apply(a, tick("dispatch")).actions;
  f.execute(a, start);
  apply(a, receipt(start, "unknown"));
  const b = f.reopen(a);
  const pending = b.read().graph;
  assert.equal(pending.tasks[0].status, "uncertain");
  assert.equal(pending.attempts[0].grant, start.intent.grant);
  assert.equal(b.claim(start.id, facts()), undefined);
  assert.deepEqual(apply(b, tick("recover")).actions, []);
  const query = pending.pending.find(a => a.intent.kind === "inspect");
  assert.equal(query.intent.original, start.id);
  f.execute(b, query);
  apply(b, receipt(start, "accepted"));
  const after = b.read().graph;
  assert.equal(after.tasks[0].status, "active");
  assert.equal(after.tasks[0].result, undefined);
  assert.equal(after.attempts.length, 1);
  assert.deepEqual(after.pending, []);
  assert.deepEqual(f.effects().map(a => a.kind), ["start", "inspect"]);
});

test("R11 a late report during unconfirmed cancellation cannot release or restart work", t => {
  const f = fixture(t);
  const a = f.open();
  apply(a, submit("T"));
  const [start] = apply(a, tick("dispatch")).actions;
  const { attempt, grant } = f.accept(a, start);
  const [cancel] = apply(a, event("stop", "A", { kind: "stop", task: "T", epoch: 0 })).actions;
  f.execute(a, cancel);
  apply(a, receipt(cancel, "unknown"));
  const b = f.reopen(a);
  assert.equal(apply(b, event("retry", "A", { kind: "retry", task: "T", epoch: 0 })).outcome, "stale");
  assert.equal(apply(b, report({ attempt, grant }, "late")).outcome, "stale");
  assert.deepEqual(apply(b, tick("recover")).actions, []);
  const pending = b.read().graph;
  assert.equal(pending.tasks[0].status, "uncertain");
  assert.equal(pending.attempts[0].grant, grant);
  assert.equal(pending.attempts[0].stopRequested, true);
  assert.equal(pending.mail.length, 0);
  apply(b, event("exit", host, { kind: "stopped", attempt, grant }));
  const after = b.read().graph;
  assert.equal(after.tasks[0].status, "cancelled");
  assert.equal(after.attempts[0].grant, undefined);
  assert.deepEqual(f.effects().map(a => a.kind), ["start", "cancel"]);
});
