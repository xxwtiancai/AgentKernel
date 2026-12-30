import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openAdoption } from "./adopt.mjs";
import { openChannel } from "../managed/review/server/review/channel.mjs";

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
