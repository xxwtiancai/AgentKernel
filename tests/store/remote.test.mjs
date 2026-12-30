import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openRemoteInbox, transaction } from "agentkernel-scheduler/sqlite";
import { reconcileRemote, trackRemote } from "agentkernel-scheduler/v2";

const target = { environmentId: "node", instance: "first", pairGeneration: 1 };
const digest = value => createHash("sha256").update(value).digest("hex");
const input = new Uint8Array([255, 0, 39, 1, 70]);
const operation = {
  scope: "team", project: "app", principal: "author", session: "s", task: "job", provider: "bytes",
  attempt: "first", requestId: "request", inputDigest: digest(input), target,
};
const identity = { operation, authorized: true, connectionGeneration: 1, writerFenced: false, retryAuthorized: false };

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "remote-"));
  const file = join(dir, "host.sqlite");
  const db = new DatabaseSync(file);
  const db2 = new DatabaseSync(file);
  t.after(() => { db.close(); db2.close(); rmSync(dir, { recursive: true, force: true }); });
  let authority = identity;
  const inbox = openRemoteInbox(db, target, () => authority);
  const again = openRemoteInbox(db2, target, () => identity);
  return { db, inbox, again, set(next) { authority = next; } };
}

test("M12.2 missing observations survive reconnect and fence a delayed first submission", t => {
  const { db, inbox, again, set } = setup(t);
  const first = again.inspect(operation).observation;
  assert.equal(first.kind, "missing");
  const pending = reconcileRemote(trackRemote(operation), first, identity);
  const current = { ...identity, connectionGeneration: 2 };
  set(current);
  const newer = inbox.inspect(operation).observation;
  assert.equal(newer.kind, "missing");
  assert.ok(newer.sequence > first.sequence);
  const observed = reconcileRemote(pending.next, newer, current);
  assert.equal(observed.kind, "unknown");
  const reopened = openRemoteInbox(db, target, () => current);
  assert.deepEqual(reopened.inspect(operation).observation, newer);
  assert.equal(reconcileRemote(observed.next, newer, current).kind, "duplicate");
  assert.throws(() => again.inspect(operation), { code: "stale" });
  assert.throws(() => again.accept(operation, input), { code: "stale" });
  assert.throws(() => again.claim(operation), { code: "stale" });
  assert.equal(inbox.claim(operation), undefined);
  const { task, duplicate } = reopened.accept(operation, input);
  assert.equal(duplicate, false);
  const receipt = inbox.inspect(operation).observation;
  assert.ok(receipt.sequence > newer.sequence);
  assert.equal(receipt.remoteTask, task);
  assert.equal(reconcileRemote(observed.next, receipt, current).kind, "unknown");
  const work = inbox.claim(operation);
  assert.equal(work.task, task);
  assert.equal(reopened.claim(operation), undefined);
});

test("M12.5 a missing receipt binds its operation without letting rejected reads advance authority", t => {
  const { inbox, again, set } = setup(t);
  set({ ...identity, authorized: false, connectionGeneration: 3 });
  assert.throws(() => inbox.inspect(operation));
  const first = again.inspect(operation).observation;
  const changed = { ...operation, attempt: "another" };
  set({ ...identity, operation: changed, connectionGeneration: 4 });
  assert.throws(() => inbox.inspect(operation));
  assert.throws(() => inbox.inspect(changed));
  assert.throws(() => inbox.accept(changed, input));
  set({ ...identity, connectionGeneration: 5 });
  assert.throws(() => inbox.inspect(operation, 1), { code: "stale" });
  assert.throws(() => inbox.accept(operation, input.slice(1)));
  assert.deepEqual(again.inspect(operation).observation, first);
  assert.equal(again.accept(operation, input).duplicate, false);
});

test("M12.2 checking for claimable work on an empty inbox also fences delayed submitters", t => {
  const { inbox, again, set } = setup(t);
  set({ ...identity, connectionGeneration: 2 });
  assert.equal(inbox.claim(operation), undefined);
  assert.throws(() => again.accept(operation, input), { code: "stale" });
  assert.equal(inbox.inspect(operation).observation.kind, "missing");
});

test("M12.2 a lost reply is reconciled by operation and the same bytes after a connection change", t => {
  const { db, inbox, again, set } = setup(t);
  const initial = trackRemote(operation);
  assert.equal(reconcileRemote(initial, inbox.inspect(operation).observation, identity).kind, "unknown");
  assert.throws(() => transaction(db, () => {
    inbox.accept(operation, input);
    throw new Error("host rollback");
  }), /host rollback/);
  const { task, duplicate } = again.accept(operation, input);
  assert.equal(duplicate, false);
  assert.deepEqual(inbox.accept(operation, input), { task, duplicate: true });
  assert.throws(() => transaction(db, () => inbox.claim(operation)));
  const work = inbox.claim(operation);
  assert.equal(work.task, task);
  assert.equal(work.key, initial.key);
  assert.deepEqual(work.input, input);
  assert.deepEqual(structuredClone(work), { task, key: initial.key, input });
  assert.equal(again.claim(operation), undefined);
  const running = reconcileRemote(initial, again.inspect(operation).observation, identity);
  assert.equal(running.kind, "unknown");
  assert.equal(inbox.started(operation, task), true);
  assert.equal(inbox.started(operation, task), false);
  const active = reconcileRemote(running.next, again.inspect(operation).observation, identity);
  assert.equal(active.kind, "reattach");
  const answer = work.input.slice().sort();
  assert.equal(inbox.complete(operation, task, answer), "applied");
  assert.equal(again.complete(operation, task, answer), "duplicate");
  assert.throws(() => again.complete(operation, task, input));
  const newConnection = { ...identity, connectionGeneration: 2 };
  set(newConnection);
  const report = inbox.inspect(operation);
  assert.equal(report.digest, digest(answer));
  assert.deepEqual(report.output, answer);
  assert.equal(reconcileRemote(active.next, report.observation, newConnection).kind, "complete");
  assert.throws(() => again.inspect(operation));
  assert.throws(() => again.accept(operation, input));
});

test("M12.5 a changed pairing or caller cannot claim or overwrite an accepted request", t => {
  const { inbox, set } = setup(t);
  set({ ...identity, authorized: false });
  assert.throws(() => inbox.accept(operation, input));
  set(identity);
  assert.throws(() => inbox.accept(operation, input.slice(1)));
  const receipt = inbox.accept(operation, input);
  assert.throws(() => inbox.complete(operation, receipt.task, input));
  for (const other of [
    { ...operation, target: { ...target, pairGeneration: 2 } },
    { ...operation, target: { ...target, instance: "new" } },
    { ...operation, attempt: "another" },
    { ...operation, inputDigest: digest(input.slice(1)) },
  ]) {
    set({ ...identity, operation: other });
    assert.throws(() => inbox.accept(other, other.inputDigest === operation.inputDigest ? input : input.slice(1)));
    assert.throws(() => inbox.claim(operation));
  }
  set(identity);
  const work = inbox.claim(operation);
  assert.throws(() => inbox.complete(operation, "wrong", work.input));
  set({ ...identity, connectionGeneration: 2 });
  assert.equal(inbox.claim(operation), undefined);
  assert.throws(() => inbox.complete(operation, work.task, work.input));
});

test("M12.2 inspecting a live task on a new connection preserves only its worker's completion", t => {
  const { inbox, again, set } = setup(t);
  const { task } = again.accept(operation, input);
  const claim = again.claim(operation);
  assert.equal(again.started(operation, task), true);
  const reconnected = { ...identity, connectionGeneration: 2 };
  set(reconnected);
  const initial = trackRemote(operation);
  const running = inbox.inspect(operation);
  assert.equal(running.observation.remoteTask, task);
  const state = reconcileRemote(initial, running.observation, reconnected);
  assert.equal(state.kind, "reattach");
  assert.throws(() => again.inspect(operation));
  assert.throws(() => again.accept(operation, input));
  assert.throws(() => again.claim(operation));
  assert.throws(() => again.started(operation, task));
  assert.throws(() => again.complete(operation, task, input));
  assert.throws(() => inbox.complete(operation, task, input));
  assert.equal(inbox.claim(operation), undefined);
  const output = claim.input.slice().sort();
  assert.equal(claim.complete(output), "applied");
  assert.equal(claim.complete(output), "duplicate");
  assert.throws(() => claim.complete(input));
  const reply = inbox.inspect(operation);
  assert.equal(reply.observation.connectionGeneration, 2);
  assert.equal(reply.observation.remoteTask, task);
  assert.equal(reconcileRemote(state.next, reply.observation, reconnected).kind, "complete");
  assert.deepEqual(reply.output, output);
  assert.throws(() => again.inspect(operation));
});

test("M12.5 a retained worker claim rechecks its real authority and the independent fence", t => {
  const { inbox, db, set } = setup(t);
  const { task } = inbox.accept(operation, input);
  const claim = inbox.claim(operation);
  for (const authority of [
    { ...identity, authorized: false },
    { ...identity, writerFenced: undefined },
    { ...identity, operation: { ...operation, target: { ...target, pairGeneration: 2 } } },
    { ...identity, operation: { ...operation, principal: "other" } },
  ]) {
    set(authority);
    assert.throws(() => claim.complete(input));
  }
  set(identity);
  const fenced = { ...identity, connectionGeneration: 2, writerFenced: true };
  const observer = openRemoteInbox(db, target, () => fenced);
  const pending = observer.inspect(operation).observation;
  assert.equal(pending.complete, false);
  assert.throws(() => claim.complete(input));
  assert.throws(() => observer.complete(operation, task, input));
  assert.equal(observer.claim(operation), undefined);
  assert.equal(observer.inspect(operation).output, undefined);
});

test("M12.5 a verified worker can confirm a delayed start, then a same-generation fence sticks", t => {
  const { inbox, again, set } = setup(t);
  const { task } = again.accept(operation, input);
  const work = again.claim(operation);
  const observer = { ...identity, connectionGeneration: 2 };
  set(observer);
  const pending = inbox.inspect(operation).observation;
  assert.equal(pending.complete, false);
  assert.throws(() => inbox.started(operation, task));
  assert.equal(work.started(), true);
  const running = inbox.inspect(operation).observation;
  assert.equal(running.complete, true);
  assert.ok(running.sequence > pending.sequence);
  set({ ...observer, writerFenced: true });
  const fenced = inbox.inspect(operation).observation;
  assert.equal(fenced.complete, false);
  assert.ok(fenced.sequence > running.sequence);
  assert.deepEqual(inbox.inspect(operation).observation, fenced);
  set(observer);
  assert.deepEqual(inbox.inspect(operation).observation, fenced);
  assert.throws(() => work.started());
  assert.throws(() => work.complete(input));
  assert.equal(inbox.claim(operation), undefined);
});
