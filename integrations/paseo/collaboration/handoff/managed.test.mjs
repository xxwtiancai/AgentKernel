import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openManaged } from "./managed.mjs";
import { openChannel, reviewFacts } from "../managed/review/server/review/channel.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const alice = { id: "alice", service: false, permissions: ["workspace.write"] };
const bob = { ...alice, id: "bob" };
const denied = { code: "REVIEW_REFUSED" };

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "paseo-managed-review-"));
  const scope = hash("installation");
  const channel = openChannel(directory, scope);
  const handles = [];
  function open(id = scope) {
    const client = openManaged(directory, id);
    handles.push(client);
    return client;
  }
  t.after(() => {
    for (const handle of handles) handle.close();
    channel.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const requests = ["T1", "T2"].map((task, index) => ({
    task, agent: "reviewer", instance: "installation", body: "Inspect this change",
    artifact: Buffer.from("version-" + index), ...(index ? {} : { successor: bob.id }),
  }));
  const client = open();
  const admissions = [];
  function admit(ticket) {
    const { action, messageId, agent, instance, body } = ticket;
    const item = channel.submission(action, alice.id);
    assert.equal(item.messageId, messageId);
    return channel.admit({ recipientId: agent, prompt: body, messageIds: [messageId], caller: { account: alice },
      admit() { admissions.push(messageId); return true; } }, reviewFacts("@host", agent, instance));
  }
  return { directory, channel, open, requests, client, admissions, admit };
}

function observation(ticket) {
  const { messageId, agent, body, task } = ticket;
  const output = "reviewed " + task;
  const identity = { pid: 232, session: hash("session"), turn: hash("turn" + messageId),
    item: hash("item" + messageId), assistant: hash("reply" + messageId), output: hash(output),
    input: hash(body), message: hash(messageId) };
  return [ticket, identity, output, { owner: alice.id, agent, ids: [messageId], body }];
}

test("Both versions enter one domain before any dispatch and an uncertain send cannot be repeated", t => {
  const { open, client, requests: [one, two], channel, admissions, admit } = fixture(t);
  for (const invalid of [{ task: one.task }, { artifact: one.artifact }, { instance: "other" }, { agent: "other" }]) {
    assert.throws(() => client.register(alice, [one, { ...two, ...invalid }]), denied);
  }
  assert.throws(() => client.register({ ...alice, service: true }, [one, two]), denied);
  assert.deepEqual(channel.store.read().graph.tasks, []);
  const [a, b] = client.register(alice, [one, two]);
  const { graph } = channel.store.read();
  assert.equal(graph.attempts.filter(item => item.grant).length, 2);
  assert.notEqual(a.messageId, b.messageId);
  assert.notEqual(a.grant, b.grant);
  assert.deepEqual(admissions, []);
  assert.deepEqual(open().register(alice, [one, two]), [a, b]);
  assert.throws(() => channel.control(alice.id, { op: "handoff", task: a.task, epoch: 0 }));
  assert.throws(() => open().register(alice, [{ ...one, successor: "other" }, two]), denied);
  assert.throws(() => client.claim(bob, a), denied);
  assert.throws(() => client.claim(alice, { ...a, action: b.action }), denied);
  assert.throws(() => open("other").claim(alice, a), denied);
  assert.equal(client.claim(alice, a), "applied");
  assert.equal(open().claim(alice, a), "duplicate");
  assert.throws(() => client.capture(...observation(a)), denied);
  assert.equal(admit(a), true);
  assert.equal(client.claim(alice, b), "applied");
  assert.equal(admit(b), true);
  assert.deepEqual(admissions, [a.messageId, b.messageId]);
});

test("A Claude report requires the actual reviewer, artifact, sender and independent client observation", t => {
  const { directory, client, requests, channel, admit } = fixture(t);
  const [a, b] = client.register(alice, requests);
  for (const ticket of [a, b]) {
    assert.equal(client.claim(alice, ticket), "applied");
    assert.equal(admit(ticket), true);
  }
  const [, first, output, sender] = observation(a);
  const [, second, reply, other] = observation(b);
  for (const bad of [
    [b, first, output, sender], [a, first, reply, sender], [a, second, reply, other],
    [a, { ...first, assistant: null }, output, sender], [a, { ...first, item: "unknown" }, output, sender],
    [a, { ...first, input: hash("chat") }, output, sender], [a, first, output, { ...sender, owner: bob.id }],
    [a, first, output, { ...sender, body: "ordinary chat" }], [a, first, output, { ...sender, agent: "other" }],
    [a, first, output, { ...sender, ids: [a.messageId, b.messageId] }],
    [{ ...a, artifact: b.artifact }, first, output, sender], [{ ...a, grant: b.grant }, first, output, sender],
  ]) assert.throws(() => client.capture(...bad), denied);
  const path = join(directory, a.messageId);
  writeFileSync(path, b.artifact);
  assert.throws(() => client.capture(...observation(a)), denied);
  writeFileSync(path, a.artifact);
  assert.throws(() => channel.collect(a.messageId, alice.id));
  assert.equal(client.capture(...observation(a)), "applied");
  assert.equal(client.capture(...observation(a)), "duplicate");
  assert.throws(() => client.capture(a, { ...first, output: hash(reply) }, reply, sender), denied);
  for (const bad of [{ turn: first.turn }, { item: first.item }, { assistant: first.assistant },
    { session: hash("other") }, { pid: 100 }]) {
    assert.throws(() => client.capture(b, { ...second, ...bad }, reply, other), denied);
  }
  assert.equal(client.capture(...observation(b)), "applied");
  assert.equal(client.inspect(alice, a.messageId).status, "captured");
  assert.equal(client.inspect(alice, a.messageId).result, undefined);
  assert.throws(() => client.release(alice, a.messageId), denied);
  assert.equal(channel.next(alice.id), null);
});

test("The installed channel settles in reverse, transfers control, and recovers both notifications once", t => {
  const { client, requests, open, channel, admit } = fixture(t);
  const [a, b] = client.register(alice, requests);
  for (const ticket of [a, b]) {
    client.claim(alice, ticket);
    assert.equal(admit(ticket), true);
    client.capture(...observation(ticket));
  }
  const move = { op: "handoff", task: a.task, epoch: 0 };
  assert.throws(() => channel.control(bob.id, move));
  assert.throws(() => channel.control(alice.id, { ...move, task: b.task }));
  assert.throws(() => channel.collect(b.messageId, bob.id));
  assert.equal(channel.collect(b.messageId, alice.id), "applied");
  assert.equal(channel.collect(b.messageId, alice.id), "duplicate");
  assert.equal(client.release(alice, b.messageId), "applied");
  assert.equal(channel.control(alice.id, move), "applied");
  assert.throws(() => channel.collect(a.messageId, alice.id));
  assert.throws(() => client.inspect(alice, a.messageId), denied);
  assert.throws(() => client.claim(alice, a), denied);
  assert.throws(() => client.inspect({ ...bob, permissions: [] }, a.messageId), denied);
  assert.equal(client.capture(...observation(a)), "duplicate");
  assert.equal(channel.collect(a.messageId, bob.id), "applied");
  client.close();
  const reopened = open();
  assert.equal(channel.collect(a.messageId, bob.id), "duplicate");
  assert.equal(reopened.release(bob, a.messageId), "applied");
  assert.equal(open().release(bob, a.messageId), "duplicate");
  const { graph } = channel.store.read();
  assert.deepEqual(graph.mail.filter(m => m.kind === "result").map(m => [m.task, m.to]),
    [[b.task, alice.id], [a.task, bob.id]]);
  assert.equal(graph.attempts.filter(item => item.grant).length, 0);
  for (const [recipient, ticket, wrong] of [[bob, a, alice], [alice, b, bob]]) {
    const result = reopened.inspect(recipient, ticket.messageId);
    assert.equal(result.status, "pending");
    assert.equal(result.artifact, hash(ticket.artifact));
    assert.equal(result.result, observation(ticket)[2]);
    assert.throws(() => channel.ack(recipient.id, result.notification));
    const item = channel.next(recipient.id);
    assert.deepEqual(item, { id: result.notification, task: ticket.task, body: result.result });
    assert.equal(reopened.inspect(recipient, ticket.messageId).status, "claimed");
    assert.throws(() => channel.ack(wrong.id, item.id));
    assert.deepEqual(channel.next(recipient.id), item);
    assert.equal(channel.ack(recipient.id, item.id), "applied");
    assert.equal(channel.ack(recipient.id, item.id), "duplicate");
    assert.equal(channel.next(recipient.id), null);
    assert.equal(open().inspect(recipient, ticket.messageId).status, "accepted");
  }
});

test("A delayed report retains its original sender even when a new account owns the task", t => {
  const { client, requests, open, channel, admit } = fixture(t);
  const [a] = client.register(alice, requests);
  client.claim(alice, a);
  assert.equal(admit(a), true);
  const move = { op: "handoff", task: a.task, epoch: 0 };
  assert.equal(channel.control(alice.id, move), "applied");
  const other = open();
  const [, identity, output, sender] = observation(a);
  assert.throws(() => other.capture(a, identity, output, { ...sender, owner: bob.id }), denied);
  assert.equal(other.capture(a, identity, output, sender), "applied");
  assert.throws(() => channel.collect(a.messageId, alice.id));
  assert.equal(channel.collect(a.messageId, bob.id), "applied");
  assert.throws(() => other.release(alice, a.messageId), denied);
  assert.equal(other.release(bob, a.messageId), "applied");
  assert.equal(channel.next(alice.id), null);
  assert.equal(channel.next(bob.id).body, output);
});
