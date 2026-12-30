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
