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
  return { channel, other, item, path, action, calls, batch, auth: facts("@host") };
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
