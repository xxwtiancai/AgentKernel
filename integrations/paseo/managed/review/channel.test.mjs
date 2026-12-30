import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openChannel, reviewFacts } from "./channel.mjs";

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "ak-inbox-"));
  const channel = openChannel(dir, "first");
  const other = openChannel(dir, "second");
  t.after(() => {
    other.close();
    channel.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const facts = actor => reviewFacts(actor, "agent", "instance");
  const actor = "alice";
  channel.store.apply({ schema: 2, scope: "first", id: "1", actor,
    fact: { kind: "submit", task: "one", lane: "one", to: "agent", input: "Inspect", after: [] },
  }, facts(actor));
  const [action] = channel.store.apply({ schema: 2, scope: "first", id: "2",
    actor: "@host", fact: { kind: "tick" },
  }, facts("@host")).actions;
  const bytes = Buffer.from("original");
  const item = channel.prepare(action.id, actor, bytes);
  const path = join(dir, item.messageId);
  writeFileSync(path, bytes);
  const calls = [];
  const batch = { recipientId: "agent", prompt: "Inspect", messageIds: [item.messageId],
    caller: { account: { id: actor, permissions: ["workspace.write"], service: false } },
    admit() { calls.push("native"); return true; } };
  return { dir, channel, other, item, path, action, calls, batch, auth: facts("@host") };
}

test("HP15 reject an artifact swapped between registration and admission before claiming the grant", t => {
  const { channel, item, path, action, calls, batch, auth } = fixture(t);
  const before = channel.store.read();
  writeFileSync(path, "changed");
  assert.throws(() => channel.prepare(action.id, "alice", Buffer.from("changed")));
  assert.throws(() => channel.admit(batch, auth));
  assert.deepEqual(calls, []);
  assert.deepEqual(channel.store.read(), before);
  writeFileSync(path, "original");
  assert.deepEqual(channel.submission(action.id, "alice"), item);
  assert.equal(channel.admit(batch, auth), true);
  assert.deepEqual(calls, ["native"]);
});

test("HP15 reject another sender, installation, target or body before a native receipt can be reused", t => {
  const { channel, other, item, batch, auth } = fixture(t);
  const verify = (origin, actor = "alice", agent = "agent", text = "Inspect") =>
    origin.verify(item.messageId, actor, agent, text);
  for (const claimed of [false, true]) {
    if (claimed) assert.equal(channel.admit(batch, auth), true);
    assert.equal(verify(channel), true);
    assert.throws(() => verify(channel, "bob"));
    assert.throws(() => verify(channel, "alice", "other"));
    assert.throws(() => verify(channel, "alice", "agent", "other"));
    assert.throws(() => verify(other));
  }
});

test("HP15 a recovered call can be collected only by the authorized successor", t => {
  const { dir, channel, item, batch, auth } = fixture(t);
  assert.equal(channel.admit(batch, auth), true);
  const message = item.messageId;
  const caller = { agent: "agent", instance: "instance", account: "alice", epoch: 1,
    submitted: [message], threadId: "thread", turnId: "turn", requestId: 1,
    inputs: [{ threadId: "thread", turnId: "turn", item: {
      id: "input", type: "userMessage", clientId: message, content: [{ type: "text", text: "Inspect" }],
    } }],
    tool: { threadId: "thread", turnId: "turn", callId: "tool", tool: "ak_report", arguments: { result: "ok" } },
  };
  assert.equal(channel.receive(caller, auth).outcome, "bound");
  const move = { op: "handoff", task: "one", epoch: 0 };
  assert.throws(() => channel.control("alice", move));
  channel.allowHandoff("one", 0, "alice", "bob");
  assert.throws(() => channel.control("bob", move));
  assert.equal(channel.control("alice", move), "applied");
  assert.throws(() => channel.control("alice", { op: "stop", task: "one", epoch: 1 }));
  assert.throws(() => channel.collect(message, "alice"));
  assert.equal(channel.collect(message, "bob"), "applied");
  assert.equal(channel.collect(message, "bob"), "duplicate");
  const results = channel.store.read().graph.mail.filter(m => m.kind === "result");
  assert.deepEqual(results.map(m => [m.to, m.body]), [["bob", "ok"]]);
});

test("HP15 a notification interrupted before acknowledgment survives reopen for its recipient only", t => {
  const { dir, channel, item, batch, auth } = fixture(t);
  assert.equal(channel.admit(batch, auth), true);
  const message = item.messageId;
  const caller = { agent: "agent", instance: "instance", account: "alice", epoch: 1,
    submitted: [message], threadId: "thread", turnId: "turn", requestId: 2,
    inputs: [{ threadId: "thread", turnId: "turn", item: {
      id: "input", type: "userMessage", clientId: message, content: [{ type: "text", text: "Inspect" }],
    } }],
    tool: { threadId: "thread", turnId: "turn", callId: "tool", tool: "ak_report", arguments: { result: "ok" } },
  };
  channel.receive(caller, auth);
  channel.collect(message, "alice");
  assert.equal(channel.next("bob"), null);
  const notification = channel.next("alice");
  assert.equal(notification.body, "ok");
  assert.throws(() => channel.ack("bob", notification.id));
  const again = openChannel(dir, "first");
  t.after(() => again.close());
  assert.deepEqual(again.next("alice"), notification);
  assert.equal(again.ack("alice", notification.id), "applied");
  assert.equal(again.ack("alice", notification.id), "duplicate");
  assert.equal(channel.next("alice"), null);
});
