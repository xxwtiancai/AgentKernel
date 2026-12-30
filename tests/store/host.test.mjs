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

test("C01 seven-step single-slot handoff survives a process exit before the last notification", t => {
  const f = fixture(t);
  const a = f.open();
  apply(a, submit("T1"));
  apply(a, submit("T2"));
  const dispatch = apply(a, tick("first")).actions;
  assert.deepEqual(dispatch.map(action => action.intent.task), ["T1"]);
  const first = f.accept(a, dispatch[0]);

  const question = { id: "Q1", kind: "question", to: "A", body: "Which version?", followOwner: true };
  const [ask] = apply(a, event("park", "W", { kind: "park", attempt: first.attempt, grant: first.grant,
    open: [question], waitFor: [{ kind: "question", id: "Q1" }] })).actions;
  assert.equal(f.accept(a, ask).target, "A");
  assert.equal(a.read().graph.attempts[0].grant, undefined);

  const [next] = apply(a, tick("second")).actions;
  const second = f.accept(a, next);
  assert.equal(second.task, "T2");
  const [r2] = apply(a, report(second, "R2")).actions;
  apply(a, release(second));
  assert.equal(f.accept(a, r2).target, "A");
  assert.equal(a.read().graph.mail.find(m => m.id === r2.intent.message).body, "R2");
  assert.deepEqual(a.read().graph.tasks.map(t => t.status), ["waiting", "succeeded"]);

  const [note] = apply(a, event("input", "A", { kind: "post", mail: {
    kind: "note", id: "n", from: "A", to: "W", body: "unrelated",
  } })).actions;
  f.accept(a, note);
  const [transfer] = apply(a, event("transfer", "A", { kind: "handoff", task: "T1", epoch: 0, to: "B" })).actions;
  assert.equal(f.accept(a, transfer).target, "B");
  assert.equal(apply(a, event("old-control", "A", { kind: "stop", task: "T1", epoch: 0 })).outcome, "stale");
  const b = f.reopen(a);
  assert.deepEqual(b.read().graph.tasks.map(t => [t.owner, t.epoch]), [["B", 1], ["A", 0]]);
  assert.equal(b.read().graph.mail.find(m => m.id === "Q1").to, "B");

  const answer = event("answer", "B", { kind: "post", mail: {
    kind: "answer", from: "B", to: "W", task: "T1", attempt: first.attempt,
    id: "reply", replyTo: "Q1", body: "first version",
  } });
  assert.equal(apply(b, answer).outcome, "applied");
  const repeated = apply(b, answer);
  assert.equal(repeated.outcome, "duplicate");
  assert.deepEqual(repeated.actions, []);
  const [resume] = apply(b, tick("resume")).actions;
  const third = f.accept(b, resume);
  assert.equal(third.kind, "resume");
  assert.equal(third.attempt, first.attempt);
  assert.deepEqual(third.messageIds, ["reply"]);
  assert.equal(new Set([first.grant, second.grant, third.grant]).size, 3);
  assert.equal(apply(b, release(first)).outcome, "stale");
  assert.equal(b.read().graph.attempts.find(a => a.id === third.attempt).grant, third.grant);
  f.close(b);

  const crash = spawnSync(process.execPath, ["--input-type=module", "--eval", `
    import { writeSync } from "node:fs";
    import { openStore } from "agentkernel-scheduler/sqlite";
    const [path, commands] = process.argv.slice(1);
    const store = openStore(path, "project");
    for (const [event, facts] of JSON.parse(commands)) {
      const d = store.apply(event, facts);
      if (d.outcome !== "applied") throw new Error(d.outcome);
    }
    writeSync(1, "committed");
    process.kill(process.pid, "SIGKILL");
  `, f.path, JSON.stringify([[report(third, "R1"), facts("W")], [release(third), facts()]])],
  { encoding: "utf8", timeout: 5000 });
  assert.ifError(crash.error);
  assert.equal(crash.signal, "SIGKILL", crash.stderr);
  assert.equal(crash.stdout, "committed");

  const restored = f.open();
  const state = restored.read().graph;
  assert.deepEqual(state.tasks.map(t => [t.id, t.result]), [["T1", "R1"], ["T2", "R2"]]);
  assert.deepEqual(state.pending.map(a => [a.intent.kind, a.intent.target]), [["deliver", "B"]]);
  const [notification] = state.pending;
  const result = state.mail.find(m => m.id === notification.intent.message);
  assert.deepEqual([result.kind, result.task, result.attempt, result.body, result.delivery],
    ["result", "T1", first.attempt, "R1", "pending"]);
  assert.equal(state.attempts.filter(a => a.grant).length, 0);
  const held = facts(host, { targets: { ...targets, B: { ...targets.B, state: "held" } } });
  assert.equal(restored.claim(notification.id, held), undefined);
  assert.deepEqual(restored.apply(tick("held"), held).actions, []);
  assert.equal(restored.read().graph.tasks[0].result, "R1");
  f.accept(restored, notification);
  assert.equal(restored.claim(notification.id, facts()), undefined);
  assert.deepEqual(restored.read().graph.pending, []);
  const effects = f.effects().map(a => [a.kind, a.target, a.task ?? a.message]);
  assert.deepEqual(effects, [
    ["start", "W", "T1"], ["deliver", "A", "Q1"], ["start", "W", "T2"],
    ["deliver", "A", r2.intent.message], ["deliver", "W", "n"], ["deliver", "B", "Q1"],
    ["resume", "W", "T1"], ["deliver", "B", notification.intent.message],
  ]);
  t.diagnostic(JSON.stringify({ boundary: crash.stdout, effects }));
});

test("F03 recovery converts abandoned claims to unknown without claiming queued work", t => {
  const f = fixture(t);
  const store = f.open();
  apply(store, submit("T"));
  const [start] = apply(store, tick("cycle")).actions;
  assert.deepEqual(store.recover(facts()).graph.pending, [start]);
  f.execute(store, start);
  const restarted = f.reopen(store);
  assert.throws(() => restarted.recover(facts(host, { authorized: false })));
  const recovered = restarted.recover(facts());
  assert.equal(recovered.graph.tasks[0].status, "uncertain");
  assert.equal(recovered.graph.pending.find(a => a.id === start.id).state, "unknown");
  assert.deepEqual(restarted.recover(facts()), recovered);
  assert.equal(restarted.claim(start.id, facts()), undefined);
  assert.deepEqual(f.effects().map(e => e.kind), ["start"]);
});

test("F03 late evidence after stop is durable, separately from the active result", t => {
  const f = fixture(t);
  const a = f.open();
  apply(a, submit("T"));
  const start = f.accept(a, apply(a, tick("open")).actions[0]);
  apply(a, event("stop", "A", { kind: "stop", task: "T", epoch: 0 }));
  const late = report(start, "R");
  assert.equal(apply(a, late).outcome, "stale");
  const b = f.reopen(a);
  assert.equal(b.read().graph.tasks[0].result, undefined);
  assert.equal(b.read().graph.attempts[0].stopRequested, true);
  assert.deepEqual(b.history(facts()).map(r => r.event), [late]);
  assert.throws(() => b.history(facts("A")));
  assert.equal(apply(b, late).outcome, "stale");
  assert.deepEqual(b.history(facts()).map(r => r.event), [late]);
});

test("F06 stopping after a lost notification does not allow redelivery under a valid key", t => {
  const f = fixture(t);
  const a = f.open();
  apply(a, submit("T"));
  const turn = f.accept(a, apply(a, tick("dispatch")).actions[0]);
  const [notice] = apply(a, report(turn, "done")).actions;
  apply(a, release(turn));
  f.execute(a, notice);
  const dedup = facts(host, { targets: { ...targets, A: { ...targets.A, caps: { ...caps, dedup: true } } } });
  a.apply(receipt(notice, "unknown"), dedup);
  apply(a, event("stop", "A", { kind: "stop", task: "T", epoch: 0 }));
  const b = f.reopen(a);
  const retry = b.apply(event("retry", host,
    { kind: "redeliver", action: notice.id, validUntilMs: 20 }), dedup);
  assert.deepEqual(retry.actions, []);
  assert.equal(b.claim(notice.id, dedup), undefined);
  assert.equal(b.read().graph.tasks[0].result, "done");
  assert.deepEqual(f.effects().map(e => e.kind), ["start", "deliver"]);
});

test("R10 a lost lookup and repeated empty reads leave one actionable manual check", t => {
  const f = fixture(t);
  const a = f.open();
  apply(a, submit("T"));
  const [start] = apply(a, tick("first")).actions;
  f.execute(a, start);
  const [check] = apply(a, receipt(start, "unknown")).actions;
  f.execute(a, check);
  const b = f.reopen(a);
  const before = b.recover(facts());
  for (const nowMs of [10, 1_000, 60_000]) {
    const current = facts(host, { nowMs });
    assert.deepEqual(b.unresolved(current), [
      { action: start.id, target: "W", task: "T", reason: "unknown", next: "reconcile" },
    ]);
    assert.deepEqual(b.recover(current), before);
    assert.equal(b.claim(start.id, current), undefined);
  }
  assert.throws(() => b.unresolved(facts("A")));
  apply(b, receipt(start, "accepted"));
  assert.deepEqual(b.unresolved(facts()), []);
  assert.deepEqual(f.effects().map(e => e.kind), ["start", "inspect"]);
});

test("F02 a stopped attempt keeps its report key across reopen and cannot settle another task", t => {
  const f = fixture(t);
  const db = f.open();
  for (const task of ["drop", "keep"]) apply(db, submit(task));
  const starts = db.apply(tick("start-both"), facts(host, { capacity: 2 })).actions;
  assert.deepEqual(starts.map(a => a.intent.task), ["drop", "keep"]);
  const [drop, keep] = starts.map(action => {
    assert.equal(db.claim(action.id, facts(host, { capacity: 2 })).state, "inflight");
    assert.equal(apply(db, receipt(action, "accepted")).outcome, "applied");
    return action.intent;
  });
  apply(db, event("stop-first", "A", { kind: "stop", task: "drop", epoch: 0 }));
  const late = report(drop, "archived");
  assert.equal(apply(db, late).outcome, "stale");
  const reader = f.reopen(db);
  const before = reader.read();
  assert.equal(apply(reader, late).outcome, "stale");
  for (const collision of [report(drop, "altered"), report(keep, "accepted"),
    event("note", "W", { kind: "post", mail: { kind: "note", id: "m", from: "W", to: "A", body: "late" } })]) {
    const input = { ...collision, id: late.id };
    assert.throws(() => reader.apply(input, facts("W", { authorized: false })));
    const decision = apply(reader, input);
    assert.equal(decision.outcome, "conflict");
    assert.deepEqual(decision.actions, []);
    assert.deepEqual(reader.read(), before);
    assert.deepEqual(reader.history(facts()).map(entry => entry.event), [late]);
  }
  assert.equal(apply(reader, report(keep, "accepted")).outcome, "applied");
});

test("R07 a scheduled retry survives two store restarts and can start only once when due", t => {
  const f = fixture(t);
  let store = f.open();
  apply(store, submit("T"));
  const first = f.accept(store, apply(store, tick("initial")).actions[0]);
  const failure = report(first, "quota");
  failure.fact.outcome = "failed";
  assert.equal(apply(store, failure).outcome, "applied");
  apply(store, release(first));
  const retry = event("retry", "A", { kind: "retry", task: "T", epoch: 0, notBeforeMs: 100 });
  assert.equal(apply(store, retry).outcome, "applied");
  assert.equal(apply(store, retry).outcome, "duplicate");
  assert.equal(apply(store, { ...retry, fact: { ...retry.fact, notBeforeMs: 5 } }).outcome, "conflict");
  for (const nowMs of [60, 70]) {
    store = f.reopen(store);
    assert.equal(store.recover(facts(host, { nowMs })).graph.attempts.length, 1);
    const check = store.apply(tick("early-" + nowMs), facts(host, { nowMs }));
    assert.deepEqual(check.actions, []);
    assert.equal(check.next.graph.attempts.length, 1);
  }
  assert.deepEqual(store.apply(tick("no-capacity"), facts(host, { nowMs: 100, capacity: 0 })).actions, []);
  const due = facts(host, { nowMs: 100 });
  const [start] = store.apply(tick("due"), due).actions;
  assert.equal(start.intent.task, "T");
  assert.notEqual(start.intent.attempt, first.attempt);
  assert.deepEqual(store.apply(tick("again"), due).actions, []);
  assert.equal(store.claim(start.id, { ...due, nowMs: 99 }), undefined);
  assert.equal(store.claim(start.id, due).state, "inflight");
  assert.equal(store.claim(start.id, due), undefined);
  assert.equal(store.read().graph.attempts.length, 2);
});

test("F13 stopping a queued resend preserves the original uncertainty until a positive receipt", t => {
  const f = fixture(t);
  let store = f.open();
  apply(store, submit("T"));
  const turn = f.accept(store, apply(store, tick("dispatch")).actions[0]);
  const [notice] = apply(store, report(turn, "done")).actions;
  apply(store, release(turn));
  f.execute(store, notice);
  const ctx = facts(host, { targets: { ...targets, A: { ...targets.A, caps: { ...caps, dedup: true } } } });
  store.apply(receipt(notice, "unknown"), ctx);
  const [again] = store.apply(event("retry", host,
    { kind: "redeliver", action: notice.id, validUntilMs: 20 }), ctx).actions;
  assert.equal(again.id, notice.id);
  apply(store, event("stop", "A", { kind: "stop", task: "T", epoch: 0 }));
  store = f.reopen(store);
  assert.equal(store.claim(notice.id, ctx), undefined);
  assert.deepEqual(store.unresolved(ctx).map(item => item.action), [notice.id]);
  assert.equal(store.apply(event("late", host,
    { kind: "receipt", action: notice.id, sendGeneration: 1, evidence: "accepted" }), ctx).outcome, "applied");
  assert.deepEqual(store.unresolved(ctx), []);
  assert.equal(store.read().graph.mail.at(-1).delivery, "suppressed");
  assert.equal(f.effects().filter(e => e.kind === "deliver").length, 1);
});
