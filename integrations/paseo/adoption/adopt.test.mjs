import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { hash, openAdoption } from "./adopt.mjs";
import { dispatchReview } from "./gateway.mjs";
import { openChannel, reviewFacts } from "../managed/review/server/review/channel.mjs";

const user = id => ({ id, service: false, permissions: ["workspace.write", "workspace.read"] });
const alice = user("alice"), bob = user("bob");
const bytes = Buffer.from("first\nsecond\nfirst\n");
const denied = { code: "review_denied" };

function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), "adopt-"));
  const channel = openChannel(directory, "scope");
  const app = openAdoption(directory, "scope", "agent", "generation");
  t.after(() => {
    app.close();
    channel.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, channel, app };
}

test("A shadow projection cannot claim a grant or mutate the installed review domain", t => {
  const { app, channel } = setup(t);
  const state = channel.store.read();
  app.switchMode(0, "shadow");
  assert.throws(() => app.submit({ ...alice, service: true }, bob, "r1", bytes), denied);
  assert.throws(() => app.submit(alice, { ...bob, permissions: [] }, "r1", bytes), denied);
  const item = app.submit(alice, bob, "r1", bytes);
  assert.equal(app.prepare(alice, item.task, bytes), null);
  assert.equal(app.compare(alice, item.task), "waiting");
  assert.throws(() => app.answer(alice, item.question, "r1"), denied);
  assert.equal(app.answer(bob, item.question, "r1"), "applied");
  assert.equal(app.answer(bob, item.question, "r1"), "duplicate");
  assert.equal(app.answer(bob, item.question, "r2"), "conflict");
  const slot = app.prepare(alice, item.task, bytes);
  assert.match(slot.message, /^l1-[a-f0-9]{64}$/);
  assert.equal(slot.preview, "ready");
  assert.deepEqual(channel.store.read(), state);
  assert.throws(() => app.switchMode(1, "managed"), { code: "drain_required" });
});

test("Managed questions and reports are bound to the original actor and artifact", t => {
  const { app, channel } = setup(t);
  app.switchMode(0, "managed");
  const a = app.submit(alice, bob, "same", bytes);
  assert.deepEqual(app.submit(alice, bob, "same", bytes), a);
  assert.throws(() => app.submit(alice, bob, "same", Buffer.from("different")), denied);
  assert.equal(app.prepare(alice, a.task, bytes), null);
  assert.equal(channel.control("bob", { op: "answer", question: a.question, body: "r1" }), "applied");
  assert.throws(() => app.prepare(bob, a.task, bytes), denied);
  assert.throws(() => app.prepare(alice, a.task, Buffer.from("crossed")), denied);
  const ready = app.prepare(alice, a.task, bytes);
  assert.match(ready.message, /^ak2-[a-f0-9]{64}$/);
  assert.throws(() => app.claim(ready.message, bob, ready.body), denied);
  assert.throws(() => app.claim(ready.message, alice, ready.body + " x"), denied);
  assert.equal(app.claim(ready.message, alice, ready.body).task, a.task);
  assert.throws(() => app.claim(ready.message, alice, ready.body), denied);
  assert.throws(() => app.switchMode(0, "native"), { code: "stale" });
  assert.throws(() => app.switchMode(1, "native"), { code: "drain_required" });
});

test("Two admitted questions cannot be confused by identical owner and document", t => {
  const { app } = setup(t);
  const first = app.submit(alice, bob, "left", bytes);
  const second = app.submit(alice, bob, "right", bytes);
  assert.notEqual(first.task, second.task);
  assert.notEqual(first.question, second.question);
  app.answer(bob, second.question, "yes");
  const ready = app.prepare(alice, second.task, bytes);
  assert.equal(ready.task, second.task);
  assert.equal(app.prepare(alice, first.task, bytes), null);
  assert.throws(() => app.answer(bob, "absent", "yes"), denied);
});

function start(app, channel, mode) {
  app.switchMode(0, mode);
  const item = app.submit(alice, bob, "review", bytes);
  if (mode === "managed") {
    channel.control(bob.id, { op: "answer", question: item.question, body: "go" });
  } else {
    app.answer(bob, item.question, "go");
  }
  const ready = app.prepare(alice, item.task, bytes);
  return app.claim(ready.message, alice, ready.body);
}

for (const mode of ["native", "managed"]) {
  test(mode + " explicit refusal ends the exact unstarted claim and permits handback", t => {
    const { app, channel } = setup(t);
    const job = start(app, channel, mode);
    const batch = { recipientId: "agent", caller: { account: alice }, prompt: job.body,
      messageIds: [job.message], admit: () => false };
    const decision = () => mode === "native" ? batch.admit() :
      channel.admit(batch, reviewFacts("@host", "agent", "generation"));
    assert.equal(app.admit(job, decision), false);
    const row = app.inspect(alice, job.task);
    assert.equal(row.phase, "refused");
    assert.equal(row.refusal.claimId, job.claimId);
    assert.equal(row.refusal.message, job.message);
    assert.equal(row.refusal.reason, "not-admitted");
    assert.throws(() => app.beginWrite(job, "later"));
    assert.ok(channel.store.read().graph.attempts.every(turn => !turn.grant));
    assert.equal(app.switchMode(1, "shadow").generation, 2);
  });

  test(mode + " uncertain admission stays frozen across reopen and cannot be converted into refusal", t => {
    const { app, channel, directory } = setup(t);
    const job = start(app, channel, mode);
    assert.throws(() => app.admit(job, () => { throw new Error("lost ack"); }), /lost ack/);
    const fresh = openAdoption(directory, "scope", "agent", "generation");
    t.after(() => fresh.close());
    assert.equal(fresh.inspect(alice, job.task).phase, "admitting");
    assert.throws(() => fresh.admit(job, () => false));
    assert.throws(() => fresh.revokeClaim({ ...alice, permissions: ["daemon.manage"] }, job));
    assert.throws(() => fresh.beginWrite(job, "late"));
    assert.throws(() => fresh.switchMode(1, "shadow"), { code: "drain_required" });
  });
}

test("A worker which no longer owns the claim cannot debit, reject or settle its replacement", t => {
  const { app, channel } = setup(t);
  const old = start(app, channel, "native");
  assert.throws(() => app.revokeClaim(bob, old), denied);
  const admin = { ...user("root"), permissions: ["daemon.manage"] };
  app.revokeClaim(admin, old);
  const current = app.claim(old.message, alice, old.body);
  assert.notEqual(old.claimId, current.claimId);
  for (const late of [false, true]) {
    let admitted = 0;
    assert.throws(() => app.admit(old, () => { admitted++; return late; }), { code: "stale" });
    assert.equal(admitted, 0);
    assert.throws(() => app.beginWrite(old, "late"), { code: "stale" });
    assert.throws(() => app.capture(old, { call: "late", message: old.message }), { code: "stale" });
    assert.equal(app.inspect(alice, old.task).claimId, current.claimId);
    if (!late) {
      assert.equal(app.admit(current, () => true), true);
      app.beginWrite(current, "real");
      assert.throws(() => app.revokeClaim(admin, current));
      assert.throws(() => app.admit(current, () => false));
      assert.throws(() => app.switchMode(1, "native"), { code: "drain_required" });
      const actual = { call: "real", claimId: current.claimId, message: current.message,
        artifact: current.artifact, summary: "actual" };
      assert.throws(() => app.capture(current, { ...actual, claimId: old.claimId }), denied);
      app.capture(current, actual);
    }
  }
  assert.equal(app.inspect(alice, old.task).output, '"actual"');
});

test("F14 one frozen input can select a launch and a question with either owner", t => {
  const source = Object.freeze({ waiting: "first", start: "second" });
  const exercise = (mode, delivery) => {
    const { app, channel, directory } = setup(t);
    app.switchMode(0, mode);
    app.switchDelivery(0, delivery);
    const waiting = app.submit(alice, bob, source.waiting, bytes);
    const work = app.submit(alice, bob, source.start, bytes);
    if (mode === "managed") channel.control(bob.id, { op: "answer", question: work.question, body: "go" });
    else app.answer(bob, work.question, "go");
    const frame = Object.freeze({ waiting: waiting.task, start: work.task, peerState: "idle" });
    assert.throws(() => app.preview(alice, alice, frame), denied);
    const snapshot = channel.store.read();
    const image = () => readFileSync(join(directory, "operations.sqlite"));
    const before = image();
    assert.deepEqual(app.preview(alice, bob, frame), { start: "ready", question: "queue" });
    assert.deepEqual(app.preview(alice, bob, { ...frame, peerState: "held" }),
      { start: "ready", question: "waiting" });
    assert.deepEqual(image(), before);
    assert.deepEqual(channel.store.read(), snapshot);
    assert.equal(app.question(bob), null);
    const ticket = app.step(alice, bob, frame, bytes);
    const notice = app.question(bob);
    assert.equal(ticket.task, work.task);
    assert.equal(notice.question, waiting.question);
    assert.equal(app.question(alice), null);
    assert.equal(app.ackQuestion(bob, notice.id), "applied");
    assert.equal(app.ackQuestion(bob, notice.id), "duplicate");
    assert.equal(app.question(bob), null);
    app.step(alice, bob, frame, bytes);
    assert.equal(app.question(bob), null);
    assert.throws(() => app.switchDelivery(0, "native"), { code: "stale" });
    const state = channel.store.read().graph;
    return {
      launch: { task: ticket.task, message: ticket.message, grant: ticket.grant, pending: state.pending,
        revision: state.revision, attempts: state.attempts },
      delivery: { ...notice, receipt: app.deliveryState().position },
    };
  };
  const native = exercise("native", "native");
  const readyOnly = exercise("managed", "native");
  const deliveryOnly = exercise("native", "managed");
  const both = exercise("managed", "managed");
  const shadow = exercise("shadow", "shadow");
  assert.deepEqual(shadow, native);
  assert.deepEqual(readyOnly.delivery, native.delivery);
  assert.deepEqual(deliveryOnly.launch, native.launch);
  assert.deepEqual(both.delivery, deliveryOnly.delivery);
  assert.deepEqual(both.launch, readyOnly.launch);
  assert.ok(readyOnly.launch.grant);
  assert.equal(native.launch.grant, undefined);
});

test("F14 a held reviewer defers just the question without redispatching the authorized work", t => {
  const { app, channel } = setup(t);
  app.switchDelivery(0, "managed");
  const first = app.submit(alice, bob, "waiting", bytes);
  const second = app.submit(alice, bob, "ready", bytes);
  app.answer(bob, second.question, "go");
  const signal = Object.freeze({ waiting: first.task, start: second.task, peerState: "held" });
  const before = channel.store.read();
  const work = app.step(alice, bob, signal, bytes);
  assert.equal(work.phase, "ready");
  assert.equal(app.question(bob), null);
  assert.equal(app.deliveryState().position, 0);
  assert.deepEqual(app.step(alice, bob, { ...signal, peerState: "idle" }, bytes), work);
  assert.equal(app.question(bob).question, first.question);
  assert.equal(app.deliveryState().position, 1);
  assert.deepEqual(channel.store.read(), before);
});

test("A refusal before a managed queue claim relinquishes its unstarted kernel grant", t => {
  const { app, channel } = setup(t);
  const job = start(app, channel, "managed");
  assert.equal(app.admit(job, () => false), false);
  const { graph } = channel.store.read();
  assert.equal(graph.tasks[0].status, "cancelled");
  assert.equal(graph.attempts[0].grant, undefined);
  assert.equal(app.switchMode(1, "native").generation, 2);
});

test("The host gateway can drain a refused submission without treating a lost reply as a refusal", async t => {
  const home = mkdtempSync(join(tmpdir(), "dispatch-"));
  const data = join(home, "plugin-data", "ak-review");
  const settings = join(home, "plugin-settings", "ak-review");
  mkdirSync(data, { recursive: true });
  mkdirSync(settings, { recursive: true });
  const installation = "8455e97a-de4f-4471-9ad7-a6a9b95128b8";
  writeFileSync(join(settings, "installation.json"), JSON.stringify({ version: 1, values: { id: installation } }));
  const scope = hash(JSON.stringify(["daemon", installation]));
  const app = openAdoption(data, scope, "agent", "instance");
  t.after(() => {
    app.close();
    rmSync(home, { recursive: true, force: true });
  });
  for (const phase of ["refused", "admitting"]) {
    const item = app.submit(alice, bob, phase, bytes);
    app.answer(bob, item.question, "go");
    const ready = app.prepare(alice, item.task, bytes);
    const batch = { recipientId: "agent", caller: { account: alice }, uploadedImages: [],
      messageIds: [ready.message], prompt: ready.body };
    await assert.rejects(dispatchReview(home, "daemon", "instance", batch, () => alice, () => {
      if (phase === "admitting") throw new Error("lost reply");
      return false;
    }), phase === "refused" ? /Unavailable review/ : /lost reply/);
    assert.equal(app.inspect(alice, item.task).phase, phase);
    assert.equal(existsSync(join(data, "reviewer.jsonl")), false);
    if (phase === "refused") assert.equal(app.switchMode(0, "shadow").generation, 1);
    else assert.throws(() => app.switchMode(1, "native"), { code: "drain_required" });
  }
});

test("A managed receiver classifies each real invocation against the original claim before writing", t => {
  const { app, channel, directory } = setup(t);
  const job = start(app, channel, "managed");
  const permit = () => channel.admit({
    recipientId: "agent", caller: { account: alice }, messageIds: [job.message], prompt: job.body,
    admit: () => true,
  }, reviewFacts("@host", "agent", "generation"));
  assert.equal(app.admit(job, permit), true);
  assert.equal(app.capture(job, null, bob), "denied");
  assert.equal(app.capture(job, null, alice), "unknown");
  const binding = app.beginWrite(job, "child-call");
  assert.equal(binding.operation, job.message);
  assert.equal(binding.version, job.artifact);
  assert.equal(binding.generation, job.generation);
  const summary = { duplicates: ["first"], lines: 3 };
  const result = { binding, message: job.message, claimId: job.claimId, artifact: job.artifact, call: "child-call", summary };
  const image = () => readFileSync(join(directory, "operations.sqlite"));
  const before = image();
  for (const [field, value] of Object.entries(binding)) {
    const altered = { ...result, binding: { ...binding, [field]: field === "generation" ? value + 1 : value + "-old" } };
    assert.equal(app.capture(job, altered, alice), "stale");
  }
  assert.equal(app.capture(job, { ...result, claimId: "replaced" }, alice), "stale");
  assert.equal(app.capture(job, { ...result, artifact: "another document" }, alice), "stale");
  assert.equal(app.capture(job, { ...result, message: "another dispatch" }, alice), "stale");
  assert.equal(app.capture(job, result, { ...alice, service: true }), "denied");
  assert.equal(app.capture(job, result, { ...alice, permissions: [] }), "denied");
  assert.deepEqual(image(), before);
  assert.equal(app.capture(job, result, alice), "apply");
  const after = image();
  const fresh = openAdoption(directory, "scope", "agent", "generation");
  t.after(() => fresh.close());
  const reopened = image();
  assert.equal(fresh.capture(job, result, alice), "duplicate");
  assert.equal(fresh.capture(job, { ...result, summary: { lines: 3, duplicates: ["first"] } }, alice), "duplicate");
  assert.equal(fresh.capture(job, { ...result, summary: { lines: 4 } }, alice), "conflict");
  assert.equal(fresh.capture({ ...job, claimId: "old" }, result, alice), "stale");
  assert.deepEqual(image(), reopened);
  assert.notDeepEqual(after, before);
  assert.equal(channel.collect(job.message, alice.id), "applied");
  assert.equal(app.collect(alice, job.task), "applied");
  const item = channel.next(alice.id);
  const step = { task: job.task, binding };
  const initial = image();
  assert.equal(app.assessAck(bob, step, item), "denied");
  assert.equal(app.assessAck(alice, { ...step, task: "missing" }, item), "unknown");
  assert.equal(app.assessAck(alice, { ...step, binding: { ...binding, instance: "prior" } }, item), "stale");
  assert.equal(app.assessAck(alice, step, { ...item, id: "older" }), "stale");
  assert.equal(app.assessAck(alice, step, { ...item, body: "changed" }), "conflict");
  assert.equal(app.assessAck(alice, step, item), "apply");
  assert.deepEqual(image(), initial);
  assert.equal(channel.ack(alice.id, item.id), "applied");
  assert.equal(app.assessAck(alice, step, item), "duplicate");
  assert.equal(app.assessAck(alice, step, { ...item, body: "changed" }), "conflict");
  const db = new DatabaseSync(join(directory, "operations.sqlite"));
  try {
    db.prepare("UPDATE local_review_jobs SET item=json_set(item,'$.reportBinding.version',?) WHERE task=?")
      .run("another-version", job.task);
  } finally {
    db.close();
  }
  const mismatched = image();
  assert.equal(app.capture(job, result, alice), "stale");
  assert.equal(app.assessAck(alice, step, item), "stale");
  assert.deepEqual(image(), mismatched);
});
