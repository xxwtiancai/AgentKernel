import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once, EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { connectAcp } from "agentkernel-scheduler/acp";

const agent = fileURLToPath(new URL("./acp-agent.mjs", import.meta.url));
const timeout = { timeout: 15000 };
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "acp-summary-"));
  const records = join(dir, "frames.jsonl");
  const read = () => readFileSync(records, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const sent = () => read().filter(row => row.received).map(row => row.received);
  const events = new EventEmitter();
  const decisions = new Map(), updates = [];
  const peers = [];
  t.after(async () => {
    for (const { process, exit } of peers) {
      if (process.exitCode === null && !process.signalCode) process.kill();
      await exit;
    }
    if (existsSync(records)) t.diagnostic(JSON.stringify({ protocol: "ACP v1", frames: read() }));
    rmSync(dir, { force: true, recursive: true });
  });

  async function start(roots = [], flags = [], subagents = true) {
    const child = spawn(process.execPath, [agent, records, ...flags], {
      cwd: dir, stdio: ["pipe", "pipe", "inherit"], env: { GITHUB_ACTIONS: "true" },
    });
    const exit = once(child, "exit");
    peers.push({ process: child, exit });
    const client = await connectAcp(child, {
      roots, subagents,
      onUpdate(event) {
        updates.push(event);
        events.emit("update");
      },
      onPermission(request, signal) {
        return new Promise(resolve => {
          decisions.set(request.sessionId, { request, signal, resolve });
          events.emit("update");
        });
      },
    });
    assert.equal(client.protocolVersion, 1);
    return { client, child, exit };
  }
  async function until(predicate) {
    while (!predicate()) {
      await once(events, "update", { signal: AbortSignal.timeout(5000) });
    }
  }
  return { dir, read, sent, updates, start, until, decisions };
}

function children(client, root) {
  const rows = client.sessions();
  const owner = rows.filter(s => s.parent === root);
  const nested = rows.find(s => s.parent && s.parent !== root);
  return {
    group: owner.find(s => s.sessionId === nested?.parent),
    total: nested, maximum: owner.find(s => s.sessionId !== nested?.parent),
  };
}

test("M10.4 a delegated child asks for a real write after the parent turn and cannot receive a prompt", timeout, async t => {
  const f = fixture(t);
  const { client, exit } = await f.start();
  const root = await client.newSession(f.dir);
  const values = [23, -9, 2, 109];
  const response = await client.prompt(root, JSON.stringify(values));
  assert.equal(response.stopReason, "end_turn");
  await f.until(() => f.decisions.size === 2);
  const { group, total, maximum } = children(client, root);
  assert.equal(group.state.state, "running");
  assert.equal(total.root, root);
  assert.equal(total.state.state, "requires_action");
  assert.equal(total.canCancel, true);
  const pending = f.decisions.get(total.sessionId);
  assert.equal(pending.request.toolCall.toolCallId, f.decisions.get(maximum.sessionId).request.toolCall.toolCallId);
  assert.notEqual(pending.request.requestId, f.decisions.get(maximum.sessionId).request.requestId);
  await assert.rejects(client.prompt(total.sessionId, "different task"), { code: "restricted" });
  await assert.rejects(client.resume(total.sessionId, f.dir), { code: "restricted" });
  await assert.rejects(client.load(total.sessionId, f.dir), { code: "restricted" });
  await assert.rejects(client.closeSession(total.sessionId), { code: "restricted" });
  pending.resolve("write");
  await f.until(() => children(client, root).total.state?.state === "idle");
  const finished = children(client, root).total;
  assert.equal(finished.canCancel, false);
  assert.throws(() => client.cancel(total.sessionId), { code: "restricted" });
  assert.equal(Number(readFileSync(join(f.dir, "total"), "utf8")), 125);
  assert.equal(f.updates.find(e => e.update.sessionUpdate === "session_message").sessionId, total.sessionId);
  assert.equal(f.updates.find(e => e.update.sessionUpdate === "session_message").update.senderSessionId, group.sessionId);
  client.cancel(maximum.sessionId);
  await f.until(() => children(client, root).maximum.state?.stopReason === "cancelled");
  await client.closeSession(root);
  client.disconnect();
  assert.deepEqual(await exit, [0, null]);
  assert.equal(f.sent().filter(row => row.params?.sessionId === total.sessionId).length, 0);
  assert.equal(existsSync(join(f.dir, "maximum")), false);
  assert.ok(f.sent()[0].params.clientCapabilities.subagents);
});

test("M10.5 parent cancellation keeps an independent sibling and its permission alive", timeout, async t => {
  const f = fixture(t);
  const { client, exit } = await f.start();
  const root = await client.newSession(f.dir);
  await client.prompt(root, JSON.stringify([3, 91, 20]));
  await f.until(() => f.decisions.size === 2);
  const { total, maximum } = children(client, root);
  const abandoned = f.decisions.get(total.sessionId);
  const active = f.decisions.get(maximum.sessionId);
  client.cancel(root);
  assert.equal(abandoned.signal.aborted, false);
  await f.until(() => children(client, root).total.state?.stopReason === "cancelled");
  assert.equal(abandoned.signal.aborted, true);
  assert.equal(active.signal.aborted, false);
  assert.equal(children(client, root).maximum.state.state, "requires_action");
  abandoned.resolve("write");
  active.resolve("write");
  await f.until(() => children(client, root).maximum.state?.stopReason === "end_turn");
  await client.closeSession(root);
  client.disconnect();
  assert.deepEqual(await exit, [0, null]);
  const answers = f.sent().filter(row => row.id === abandoned.request.requestId && row.result);
  assert.deepEqual(answers.map(a => a.result.outcome), [{ outcome: "cancelled" }]);
  assert.deepEqual(f.sent().filter(row => row.method === "session/cancel").map(row => row.params.sessionId), [root]);
  assert.equal(Number(readFileSync(join(f.dir, "maximum"), "utf8")), 91);
  assert.equal(existsSync(join(f.dir, "total")), false);
});

test("M10.5 disconnected work becomes unknown and replay cannot revive cancellation", timeout, async t => {
  const f = fixture(t);
  const { client, child, exit } = await f.start();
  const root = await client.newSession(f.dir);
  await client.prompt(root, JSON.stringify([77, 12]));
  await f.until(() => f.decisions.size === 2);
  const { total } = children(client, root);
  const old = f.decisions.get(total.sessionId);
  child.kill("SIGKILL");
  assert.deepEqual(await exit, [null, "SIGKILL"]);
  await client.closed;
  assert.equal(children(client, root).total.active, false);
  assert.equal(children(client, root).total.canCancel, false);
  assert.equal(children(client, root).total.state, null);
  assert.equal(old.signal.aborted, true);
  old.resolve("write");
  const next = await f.start([root]);
  await next.client.load(root, f.dir);
  assert.equal(children(next.client, root).total.state, null);
  assert.throws(() => next.client.cancel(total.sessionId), { code: "restricted" });
  assert.ok(f.updates.some(e => e.historical && e.update.sessionId === total.sessionId));
  await next.client.resume(root, f.dir);
  assert.equal(children(next.client, root).total.state.state, "unknown");
  assert.equal(children(next.client, root).total.canCancel, false);
  await assert.rejects(next.client.resume(root, join(f.dir, "wrong")), { code: -32602 });
  assert.equal(children(next.client, root).total.active, false);
  assert.equal(children(next.client, root).total.canCancel, false);
  assert.equal(children(next.client, root).total.state, null);
  assert.equal(f.sent().filter(row => row.method === "session/prompt").length, 1);
  assert.equal(existsSync(join(f.dir, "total")), false);
});

test("M10.5 a peer without resume or load support receives neither operation", timeout, async t => {
  const f = fixture(t);
  const { client } = await f.start([], ["fresh-only"], false);
  const root = await client.newSession(f.dir);
  await assert.rejects(client.load(root, f.dir), { code: "unsupported" });
  await assert.rejects(client.resume(root, f.dir), { code: "unsupported" });
  await assert.rejects(client.load(randomUUID(), f.dir), { code: "restricted" });
  await client.prompt(root, JSON.stringify([2, 4, 19]));
  assert.deepEqual(f.sent().map(row => row.method), ["initialize", "session/new", "session/prompt"]);
  assert.equal(f.sent()[0].params.clientCapabilities.subagents, undefined);
  assert.equal(f.updates[0].update.content.text, "25");
});

test("A child cannot be reparented and a protocol violation clears live authority", timeout, async t => {
  const f = fixture(t);
  const { client } = await f.start([], ["invalid-parent"]);
  const root = await client.newSession(f.dir);
  await assert.rejects(client.prompt(root, JSON.stringify([2, 11])), { code: "protocol" });
  assert.equal((await client.closed).code, "protocol");
  assert.ok(client.sessions().every(row => !row.active && !row.canCancel));
});
