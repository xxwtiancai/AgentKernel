import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { backupStore, migrateStore, openOperations, openStore } from "agentkernel-scheduler/sqlite";
import { fixture } from "./crash-child.mjs";

const scope = "work";
const receiver = fileURLToPath(new URL("./operations-receiver.mjs", import.meta.url));

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-operations-"));
  const inbox = join(dir, "inbox.db");
  const path = join(dir, "host.db");
  let db, store, ops, host, access, lookups = 0;
  function close() {
    ops.close();
    store.close();
    db.close();
  }
  function open(settings) {
    db = new DatabaseSync(path);
    store = openStore(db, scope, settings);
    host = fixture(store, scope, { lookup: false, dedup: true });
    host.facts.generation = store.read().generation;
    access = { scope, operator: "Sam", permissions: ["inspect", "recover", "track", "note", "accept-risk", "reconcile"],
      facts: host.facts };
    ops = openOperations(db, scope, {
      current: () => access, reviewWithinMs: 50, store: settings,
      verify(reference) {
        lookups++;
        const source = new DatabaseSync(inbox, { readOnly: true });
        try {
          const row = source.prepare("SELECT binding, body FROM decisions WHERE rowid=?").get(reference);
          if (!row) return;
          return { binding: JSON.parse(row.binding), evidence: row.body === null ? "rejected" : "accepted" };
        } finally {
          source.close();
        }
      },
    });
  }
  open();
  t.after(() => {
    close();
    rmSync(dir, { recursive: true, force: true });
  });
  host.submit();
  const [start] = host.tick("dispatch").actions;
  const effect = host.claim(start.id);
  function receive(fence = false, binding = {
    scope, generation: 1, target: "worker", instance: "worker", action: start.id,
  }, work = effect) {
    const result = spawnSync(process.execPath, [receiver, inbox], {
      input: JSON.stringify({ effect: work, binding, fence }), encoding: "utf8", timeout: 5000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  return { get db() { return db; }, get store() { return store; }, get ops() { return ops; },
    get host() { return host; }, get access() { return access; }, get lookups() { return lookups; },
    migrate(kind) {
      const { watermark: expected } = backupStore(db, scope, host.facts);
      return migrateStore(db, { kind, id: kind + expected.generation, expected },
        { ...host.facts, writersFenced: true });
    },
    reopen(settings) { close(); open(settings); }, start, effect, receive };
}

test("M18.5 P21.E02 P27.U03 a persistent unknown has a deadline, a frozen turn and a read-only audit", t => {
  const f = setup(t);
  f.reopen();
  f.ops.recover();
  const [first] = f.ops.inspect();
  assert.equal(first.reviewByMs, 60);
  assert.equal(first.next, "reconcile");
  assert.equal(first.grant, f.start.intent.grant);
  assert.equal(first.task, "T");
  assert.equal(first.attempt, f.start.intent.attempt);
  assert.equal(first.reason, "interrupted");
  const before = f.store.read();
  const note = { id: "check", cursor: first.cursor, kind: "note", reason: "expired", reference: "lookup-3" };
  const correction = f.ops.review(note);
  assert.deepEqual(f.ops.review(note), correction);
  assert.throws(() => f.ops.review({ ...note, reason: "missing" }), { code: "conflict" });
  assert.throws(() => f.ops.review({ ...note, id: "racing" }), { code: "stale" });
  f.reopen();
  f.access.facts.nowMs = 60;
  f.ops.recover();
  f.db.exec("PRAGMA query_only=ON");
  const [due] = f.ops.inspect();
  assert.equal(due.next, "escalate");
  assert.equal(due.reviewByMs, 60);
  assert.equal(due.reason, "expired");
  assert.equal(due.latest.reference, "lookup-3");
  assert.deepEqual(f.ops.inspect(), [due]);
  assert.equal(f.ops.history(f.start.id).length, 2);
  assert.equal(f.lookups, 0);
  assert.ok(!JSON.stringify(due).includes(f.effect.body));
  f.db.exec("PRAGMA query_only=OFF");
  f.access.operator = "Lee";
  const risk = { id: "risk", cursor: due.cursor, kind: "accept-risk", reference: "ticket-9" };
  assert.throws(() => f.ops.review({ ...risk, evidence: "accepted" }), TypeError);
  f.ops.review(risk);
  assert.deepEqual(f.store.read(), before);
  assert.deepEqual(f.ops.history(f.start.id).map(r => [r.operator, r.kind]),
    [["Sam", "track"], ["Sam", "note"], ["Lee", "accept-risk"]]);
  assert.equal(f.ops.inspect()[0].next, "escalate");
  assert.equal(f.store.claim(f.start.id, f.host.facts), undefined);
  assert.deepEqual(f.host.tick("waiting").actions, []);
  assert.equal(f.store.read().graph.attempts.length, 1);
});

test("M18.5 F03 an independent receiver record and operator audit commit together", t => {
  const f = setup(t);
  const row = f.receive();
  assert.equal(row.body, f.effect.body);
  f.reopen();
  f.ops.recover();
  const [{ cursor }] = f.ops.inspect();
  const command = { id: "resolve", kind: "reconcile", cursor, reference: String(row.ref) };
  assert.throws(() => f.ops.review({ ...command, reference: "999" }), { code: "evidence" });
  f.db.exec("BEGIN IMMEDIATE");
  const entry = f.ops.review(command);
  assert.equal(entry.evidence, "accepted");
  assert.deepEqual(f.ops.inspect(), []);
  f.db.exec("ROLLBACK");
  f.reopen();
  assert.equal(f.ops.history(f.start.id).length, 1);
  assert.equal(f.store.read().graph.tasks[0].status, "uncertain");
  assert.deepEqual(f.ops.review(command), entry);
  f.reopen();
  assert.deepEqual(f.ops.review(command), entry);
  assert.equal(f.lookups, 3);
  const { graph, receipts } = f.store.read();
  assert.equal(graph.tasks[0].status, "active");
  assert.equal(graph.attempts[0].grant, f.start.intent.grant);
  assert.equal(receipts.at(-1).decisionId, entry.decisionId);
  assert.equal(f.ops.history(f.start.id).length, 2);
  assert.deepEqual(f.ops.inspect(), []);
  assert.deepEqual(f.host.tick("again").actions, []);
});

test("M18.5 F03 a durable receiver fence proves non-execution and permits a fresh owner retry", t => {
  const f = setup(t);
  const row = f.receive(true);
  assert.equal(row.body, null);
  f.ops.recover();
  const [{ cursor }] = f.ops.inspect();
  const outcome = f.ops.review({ kind: "reconcile", id: "verify", cursor, reference: String(row.ref) });
  assert.equal(outcome.evidence, "rejected");
  f.reopen();
  assert.equal(f.receive().body, null);
  assert.equal(f.store.read().graph.attempts[0].grant, undefined);
  assert.equal(f.store.read().graph.tasks[0].status, "failed");
  assert.deepEqual(f.ops.inspect(), []);
  f.host.apply("retry", { kind: "retry", task: "T", epoch: 0 }, "owner");
  const [retry] = f.host.tick("new").actions;
  assert.notEqual(retry.intent.attempt, f.start.intent.attempt);
  const work = f.host.claim(retry.id);
  const received = f.receive(false, { ...cursor.binding, action: retry.id }, work);
  assert.equal(received.body, work.body);
  assert.notEqual(received.ref, row.ref);
});

test("M18.5 P19.U07 P31.E01 changed authority, stale views and a different endpoint cannot decide", t => {
  const f = setup(t);
  f.ops.recover();
  const [{ cursor }] = f.ops.inspect();
  const row = f.receive(false, { ...cursor.binding, instance: "another-worker" });
  const command = { id: "check", kind: "reconcile", cursor, reference: String(row.ref) };
  const before = f.store.read();
  f.access.permissions = ["inspect"];
  assert.deepEqual(f.ops.inspect()[0].allowed, []);
  assert.throws(() => f.ops.review(command), { code: "denied" });
  f.access.permissions.push("reconcile");
  f.access.scope = "another";
  assert.throws(() => f.ops.history(f.start.id), { code: "denied" });
  f.access.scope = scope;
  f.access.facts.policy = "changed";
  assert.throws(() => f.ops.review(command), { code: "stale" });
  f.access.facts.policy = "v1";
  assert.equal(f.lookups, 0);
  assert.throws(() => f.ops.review(command), { code: "evidence" });
  assert.deepEqual(f.store.read(), before);
  f.host.tick("advance");
  assert.throws(() => f.ops.review(command), { code: "stale" });
  assert.equal(f.lookups, 1);
  assert.equal(f.ops.history(f.start.id).length, 1);
  f.access.facts.authorized = false;
  assert.throws(() => f.ops.inspect(), { code: "denied" });
});

test("M18.4 tracking active work leaves claims alone and cannot acknowledge a cancellation as stopped", t => {
  const f = setup(t);
  assert.deepEqual(f.ops.track(), []);
  assert.equal(f.store.read().graph.pending[0].state, "inflight");
  const received = f.receive();
  f.host.receipt(f.start.id, "unknown");
  assert.equal(f.ops.inspect()[0].next, "track");
  const [pending] = f.ops.track();
  assert.equal(pending.reason, "unknown");
  f.ops.review({ cursor: pending.cursor, kind: "reconcile", reference: String(received.ref), id: "start" });
  const [cancel] = f.host.apply("stop", { kind: "stop", task: "T", epoch: 0 }, "owner").actions;
  assert.equal(f.store.claim(cancel.id, f.host.facts).intent.kind, "cancel");
  const stop = f.receive(false, { ...pending.cursor.binding, action: cancel.id },
    { id: cancel.id, body: "stop" });
  const [unknown] = f.ops.recover();
  assert.equal(unknown.kind, "cancel");
  const ack = { id: "stop", kind: "reconcile", cursor: unknown.cursor, reference: String(stop.ref) };
  assert.equal(f.ops.review(ack).evidence, "accepted");
  f.reopen();
  const [waiting] = f.ops.inspect();
  assert.equal(waiting.grant, f.start.intent.grant);
  assert.equal(waiting.reason, "awaiting-stop");
  assert.equal(f.store.read().graph.tasks[0].status, "stopping");
  assert.deepEqual(f.host.tick("while-stopping").actions, []);
});

function pendingRetry(t) {
  const f = setup(t);
  const accepted = f.receive();
  const [start] = f.ops.recover();
  f.ops.review({ id: "start", kind: "reconcile", cursor: start.cursor, reference: String(accepted.ref) });
  const [note] = f.host.apply("note", { kind: "post", mail: {
    id: "n", from: "worker", to: "owner", kind: "note", body: "update",
  } }, "worker").actions;
  const first = f.host.claim(note.id);
  const binding = { scope, generation: 1, target: "owner", instance: "owner", action: note.id,
    sendGeneration: note.sendGeneration };
  const original = f.receive(false, binding, first);
  const [case1] = f.ops.recover();
  const [retry] = f.host.apply("resend", { kind: "redeliver", action: note.id, validUntilMs: 30 }).actions;
  assert.equal(retry.sendGeneration, 2);
  return { f, note, case1, retry, binding, original };
}

test("M05.4 M18.5 a late positive receipt identifies the original send across a deduplicated retry", t => {
  const { f, note, case1, retry, binding, original } = pendingRetry(t);
  f.host.facts.nowMs = 20;
  const second = f.host.claim(note.id);
  assert.equal(f.ops.inspect()[0].state, "inflight");
  assert.deepEqual(f.receive(false, { ...binding, sendGeneration: retry.sendGeneration }, second), original);
  const [case2] = f.ops.recover();
  assert.equal(case2.cursor.binding.sendGeneration, 2);
  assert.equal(case2.reviewByMs, case1.reviewByMs);
  assert.equal(case2.latest.cursor.binding.sendGeneration, 2);
  assert.equal(case2.latest.reason, "interrupted");
  const command = { kind: "reconcile", id: "received", reference: String(original.ref) };
  assert.throws(() => f.ops.review({ ...command, cursor: case1.cursor }), { code: "stale" });
  const entry = f.ops.review({ ...command, cursor: case2.cursor });
  assert.equal(entry.observedSendGeneration, 1);
  assert.equal(f.store.read().graph.mail[0].delivery, "accepted");
  assert.deepEqual(f.ops.inspect(), []);
});

test("M18.5 F13 an unclaimed expired retry remains visible and accepts proof for the original send", t => {
  const { f, note, original, case1 } = pendingRetry(t);
  f.reopen({ watermark: f.migrate("upgrade") });
  f.host.facts.nowMs = 60;
  assert.equal(f.store.claim(note.id, f.host.facts), undefined);
  const [pending] = f.ops.inspect();
  assert.equal(pending.next, "escalate");
  assert.equal(pending.state, "ready");
  assert.equal(pending.redeliveryUntilMs, 30);
  assert.equal(pending.reviewByMs, case1.reviewByMs);
  assert.equal(pending.latest.cursor.binding.sendGeneration, 1);
  assert.equal(pending.cursor.writerGeneration, 2);
  assert.equal(pending.cursor.binding.sendGeneration, 2);
  assert.deepEqual(f.ops.recover(), [pending]);
  const result = f.ops.review({ kind: "reconcile", cursor: pending.cursor,
    id: "delayed", reference: String(original.ref) });
  assert.equal(result.observedGeneration, 1);
  assert.equal(result.observedSendGeneration, 1);
  assert.equal(f.store.read().graph.mail[0].delivery, "accepted");
  assert.deepEqual(f.ops.inspect(), []);
});

test("F10 M18.5 in-place cutovers retain the original proof binding, deadline and audit", t => {
  const f = setup(t);
  const accepted = f.receive();
  const [first] = f.ops.recover();
  const finding = f.ops.review({ kind: "note", id: "missing", cursor: first.cursor,
    reference: "search", reason: "missing" });
  const watermark = f.migrate("upgrade");
  assert.throws(() => f.ops.inspect());
  f.reopen({ watermark });
  f.host.facts.nowMs = 45;
  const [up] = f.ops.track();
  assert.equal(up.cursor.writerGeneration, 2);
  assert.deepEqual(up.cursor.binding, first.cursor.binding);
  assert.deepEqual(up.latest, finding);
  assert.equal(up.reviewByMs, first.reviewByMs);
  const command = { kind: "reconcile", reference: String(accepted.ref), id: "verified" };
  assert.throws(() => f.ops.review({ ...command, cursor: first.cursor }), { code: "stale" });
  const risk = f.ops.review({ kind: "accept-risk", id: "risk", cursor: up.cursor, reference: "ticket" });
  f.migrate("rollback");
  f.reopen();
  f.host.facts.nowMs = 61;
  const [down] = f.ops.inspect();
  assert.equal(down.next, "escalate");
  assert.equal(down.cursor.writerGeneration, 3);
  assert.deepEqual(down.cursor.binding, first.cursor.binding);
  assert.deepEqual(down.latest, risk);
  assert.throws(() => f.ops.review({ ...command, cursor: up.cursor }), { code: "stale" });
  const result = f.ops.review({ ...command, cursor: down.cursor });
  assert.equal(result.evidence, "accepted");
  assert.equal(f.store.read().graph.tasks[0].status, "active");
  assert.deepEqual(f.ops.history(f.start.id), [first.latest, finding, risk, result]);
});

test("F10 M18.5 a revoked writer cannot change the review log or submit an observation", t => {
  const f = setup(t);
  f.host.receipt(f.start.id, "unknown");
  let mark = f.migrate("upgrade");
  f.reopen({ watermark: mark, getWatermark: () => mark });
  const current = mark;
  mark = undefined;
  assert.throws(() => f.ops.track(), /writer authority/);
  assert.deepEqual(f.ops.history(f.start.id), []);
  mark = current;
  const [tracked] = f.ops.track();
  mark = undefined;
  for (const review of [{ kind: "note", reason: "missing" }, { kind: "accept-risk" }, { kind: "reconcile" }]) {
    const command = { id: review.kind, cursor: tracked.cursor, reference: "unavailable", ...review };
    assert.throws(() => f.ops.review(command), /writer authority/);
  }
  assert.equal(f.lookups, 0);
  assert.deepEqual(f.ops.history(f.start.id), [tracked.latest]);
  mark = current;
  assert.equal(f.ops.review({ id: "after", cursor: tracked.cursor, kind: "note",
    reason: "missing", reference: "search" }).kind, "note");
});
