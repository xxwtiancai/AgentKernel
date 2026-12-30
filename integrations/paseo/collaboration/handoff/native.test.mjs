import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openNative } from "./native.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const alice = { id: "alice", service: false, permissions: ["workspace.read", "workspace.write"] };
const bob = { ...alice, id: "bob" };
const denied = { code: "REVIEW_REFUSED" };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "paseo-a1-"));
  const file = join(dir, "native.sqlite");
  const handles = [];
  const open = (scope = "one") => {
    const handle = openNative(file, scope);
    handles.push(handle);
    return handle;
  };
  t.after(() => {
    for (const handle of handles) handle.close();
    rmSync(dir, { force: true, recursive: true });
  });
  const tickets = ["first", "second"].map((task, i) => ({
    task, agent: "reviewer", instance: "device", messageId: "message-" + i,
    body: "Inspect the change", artifact: Buffer.from("revision-" + i),
    ...(i === 0 && { successor: bob.id }),
  }));
  const captures = tickets.map(ticket => {
    const { agent, body, messageId } = ticket;
    const output = "test observation for " + ticket.task;
    const identity = { pid: 121, session: hash("shared session"), turn: hash("turn" + messageId),
      item: hash("item" + messageId), assistant: hash("response" + messageId),
      input: hash(body), output: hash(output), message: hash(messageId) };
    const sender = { owner: alice.id, agent, ids: [messageId], body };
    return [ticket, identity, output, sender];
  });
  return { open, native: open(), tickets, captures };
}

test("A1 registers both distinct revisions together and claims each native send once", t => {
  const { open, native, tickets: [a, b], captures } = fixture(t);
  for (const wrong of [{ ...a, task: "other" }, { ...b, agent: "other" }, { ...b, instance: "other" },
    { ...b, artifact: a.artifact }, { ...b, task: a.task }, { ...b, messageId: a.messageId }]) {
    assert.throws(() => native.register(alice, [a, wrong]), denied);
    assert.throws(() => native.claim(alice, a), denied);
  }
  assert.throws(() => native.register({ ...alice, service: true }, [a, b]), denied);
  assert.equal(native.register(alice, [a, b]), "applied");
  assert.equal(open().register(alice, [a, b]), "duplicate");
  assert.throws(() => native.register(alice, [a, { ...b, body: "changed" }]), denied);
  assert.throws(() => native.register(alice, [{ ...a, successor: "mallory" }, b]), denied);
  assert.throws(() => native.register(alice, [a]), denied);
  assert.throws(() => native.claim(bob, a), denied);
  assert.throws(() => native.claim(alice, { ...a, artifact: b.artifact }), denied);
  assert.throws(() => native.capture(...captures[0]), denied);
  assert.equal(native.claim(alice, a), "applied");
  assert.equal(open().claim(alice, a), "duplicate");
  assert.equal(native.claim(alice, b), "applied");
  assert.equal(native.inspect(alice, a.messageId).status, "inflight");
  assert.equal(native.inspect(alice, b.messageId).status, "inflight");
  assert.throws(() => open("other").claim(alice, b), denied);
});

test("A1 binds physical invocation, submitted identity, prompt and observed bytes before settlement", t => {
  const { native, tickets, captures: [[a, proof, text, sender], second] } = fixture(t);
  native.register(alice, tickets);
  for (const ticket of tickets) native.claim(alice, ticket);
  const [b, other, answer, source] = second;
  for (const bad of [
    [{ ...a, artifact: b.artifact }, proof, text, sender],
    [{ ...a, instance: "foreign" }, proof, text, sender],
    [a, proof, text, { ...sender, agent: "foreign" }],
    [a, proof, text, { ...sender, owner: bob.id }],
    [a, proof, text, { ...sender, ids: [a.messageId, b.messageId] }],
    [a, proof, text, { ...sender, body: "ordinary chat" }],
    [a, other, answer, source], [a, proof, answer, sender],
    [a, { ...proof, message: other.message }, text, sender],
    [a, { ...proof, input: hash("ordinary chat") }, text, sender],
    [a, { ...proof, assistant: undefined }, text, sender],
  ]) assert.throws(() => native.capture(...bad), denied);
  assert.throws(() => native.collect(alice, a.messageId), denied);
  assert.equal(native.capture(a, proof, text, sender), "applied");
  for (const changed of [{ session: hash("other") }, { pid: 200 }, { turn: proof.turn },
    { item: proof.item }, { assistant: proof.assistant }]) {
    assert.throws(() => native.capture(b, { ...other, ...changed }, answer, source), denied);
  }
  assert.throws(() => native.capture(a, { ...proof, output: hash(answer) }, answer, sender), denied);
  assert.equal(native.capture(a, proof, text, sender), "duplicate");
  assert.equal(native.capture(...second), "applied");
  assert.equal(native.next(alice), null);
});

test("A1 settles in reverse and delivers only to the current account across reopen and repeated ACK", t => {
  const { open, native, tickets: [a, b], captures } = fixture(t);
  native.register(alice, [a, b]);
  for (const ticket of [a, b]) native.claim(alice, ticket);
  for (const capture of captures) native.capture(...capture);
  native.close();
  const receiver = open();
  assert.throws(() => receiver.handoff(bob, a.task, 0), denied);
  assert.throws(() => receiver.handoff(alice, b.task, 0), denied);
  assert.throws(() => receiver.handoff(alice, a.task, 1), denied);
  assert.throws(() => receiver.collect(bob, b.messageId), denied);
  assert.equal(receiver.collect(alice, b.messageId), "applied");
  assert.equal(receiver.collect(alice, b.messageId), "duplicate");
  assert.equal(receiver.handoff(alice, a.task, 0), "applied");
  assert.throws(() => receiver.handoff(alice, a.task, 0), denied);
  assert.throws(() => receiver.collect(alice, a.messageId), denied);
  assert.throws(() => receiver.inspect(alice, a.messageId), denied);
  assert.throws(() => receiver.collect({ ...bob, permissions: ["workspace.read"] }, a.messageId), denied);
  assert.equal(receiver.collect(bob, a.messageId), "applied");
  receiver.close();
  const after = open();
  assert.equal(after.collect(bob, a.messageId), "duplicate");
  assert.equal(after.inspect(bob, a.messageId).result, captures[0][2]);
  assert.equal(after.inspect(alice, b.messageId).result, captures[1][2]);
  const one = after.next(bob), two = after.next(alice);
  assert.notEqual(one.id, two.id);
  assert.deepEqual([one.task, one.body], [a.task, captures[0][2]]);
  assert.deepEqual([two.task, two.body], [b.task, captures[1][2]]);
  assert.throws(() => after.ack(alice, one.id), denied);
  assert.throws(() => after.ack(bob, two.id), denied);
  assert.throws(() => after.next({ ...bob, service: true }), denied);
  assert.equal(open("other").next(bob), null);
  assert.deepEqual(open().next(bob), one);
  assert.equal(after.ack(bob, one.id), "applied");
  assert.equal(open().ack(bob, one.id), "duplicate");
  assert.equal(after.ack(alice, two.id), "applied");
  assert.equal(after.next(bob), null);
  assert.equal(after.next(alice), null);
  assert.equal(after.inspect(bob, a.messageId).status, "accepted");
});

test("A1 keeps the first valid settlement order and never treats an unclaimed notice as received", t => {
  const { open, native, tickets: [a, b], captures } = fixture(t);
  native.register(alice, [a, b]);
  native.claim(alice, a);
  native.claim(alice, b);
  const peer = open();
  peer.capture(...captures[1]);
  native.capture(...captures[0]);
  peer.collect(alice, b.messageId);
  native.collect(alice, a.messageId);
  assert.throws(() => native.handoff(alice, a.task, 0), denied);
  const { notification } = peer.inspect(alice, b.messageId);
  assert.throws(() => peer.ack(alice, notification), denied);
  const first = native.next(alice);
  assert.equal(first.id, notification);
  assert.equal(first.task, b.task);
  assert.deepEqual(peer.next(alice), first);
  assert.equal(peer.ack(alice, first.id), "applied");
  assert.equal(native.ack(alice, first.id), "duplicate");
  assert.equal(native.next(alice).task, a.task);
});

test("A1 accepts a late original reviewer after transfer without reviving the old owner", t => {
  const { open, native, tickets: [a, b], captures } = fixture(t);
  native.register(alice, [a, b]);
  native.claim(alice, a);
  native.claim(alice, b);
  native.handoff(alice, a.task, 0);
  const active = open();
  assert.throws(() => active.register(alice, [a, b]), denied);
  assert.throws(() => active.claim(alice, a), denied);
  assert.throws(() => active.claim(bob, a), denied);
  assert.equal(active.capture(...captures[0]), "applied");
  assert.equal(active.inspect(bob, a.messageId).result, undefined);
  assert.throws(() => native.collect(alice, a.messageId), denied);
  assert.equal(active.collect(bob, a.messageId), "applied");
  assert.equal(active.capture(...captures[0]), "duplicate");
  assert.equal(native.next(alice), null);
  assert.equal(native.next(bob).task, a.task);
});
