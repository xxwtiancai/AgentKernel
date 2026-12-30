import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { reconcileRemote, selectEnvironment, trackRemote } from "agentkernel-scheduler/v2";

test("HT07 loopback receiver retains one live task across a lost launch response", { timeout: 15000 }, async t => {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const dir = mkdtempSync(join(tmpdir(), "ak-placement-"));
  const key = environmentId => ({ environmentId, instance: environmentId + "/1", pairGeneration: 1 });
  const scope = { scope: "test", principal: "customer", project: "inbox", provider: "numbers" };
  const candidates = ["one", "two"].map(id => ({
    ...key(id), tags: [], capabilities: [], weight: id === "one" ? 9 : 10, receivedAt: 1,
    connected: true, heartbeatUntilMs: 20,
    resources: { sampledAt: 1, cpuCount: 2, cpuUtilization: 0.1, availableMemoryBytes: 100, totalMemoryBytes: 200 },
  }));
  const children = candidates.map(host => fork(new URL("receiver.mjs", import.meta.url), [dir, host.instance],
    { execArgv: [], env: { GITHUB_ACTIONS: "true" } }));
  const exits = children.map(child => once(child, "exit"));
  t.after(async () => {
    for (const child of children) if (child.connected) child.disconnect();
    await Promise.all(exits);
    rmSync(dir, { recursive: true, force: true });
  });
  const peers = await Promise.all(children.map((child, i) => Promise.race([
    once(child, "message").then(([info]) => info),
    exits[i].then(() => { throw new Error("Receiver unavailable"); }),
  ])));
  const choice = selectEnvironment(scope, { ...scope, revision: 1, complete: true, nowMs: 2, candidates,
    permitted: candidates.map(c => key(c.environmentId)) });
  assert.deepEqual(choice.target, key("two"));
  const peer = peers.find(p => p.instance === choice.target.instance);
  const input = JSON.stringify([12, 1, 4, 3]);
  const operation = { ...scope, session: "numbers", task: "sort", attempt: "1", target: choice.target,
    requestId: "sort-1", inputDigest: createHash("sha256").update(input).digest("hex") };
  const record = trackRemote(operation);
  const path = join(dir, "intent");
  writeFileSync(path, JSON.stringify(record), { flush: true });
  async function call(action, payload) {
    const response = await fetch("http://127.0.0.1:" + peer.port + "/" + action,
      { method: "POST", signal: AbortSignal.timeout(3000), body: JSON.stringify(payload) });
    return response.json();
  }
  await assert.rejects(call("start", { key: record.key, input }), TypeError);
  const load = () => JSON.parse(readFileSync(path, "utf8"));
  const restored = load();
  const authority = { operation, authorized: true, retryAuthorized: false, writerFenced: false, connectionGeneration: 2 };
  const proof = { connectionGeneration: 2, complete: true };
  const running = { ...await call("inspect", { key: restored.key }), ...proof, sequence: 1 };
  const attached = reconcileRemote(restored, running, authority);
  assert.equal(attached.kind, "reattach");
  writeFileSync(path, JSON.stringify(attached.next), { flush: true });
  assert.equal(reconcileRemote(load(), running, authority).kind, "duplicate");
  const completed = { ...await call("finish", { key: restored.key }), ...proof, sequence: 2 };
  const result = reconcileRemote(load(), completed, authority);
  assert.equal(result.kind, "complete");
  assert.equal(result.next.remoteTask, attached.next.remoteTask);
  const starts = readFileSync(join(dir, "starts"), "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(starts, [{ pid: children[1].pid, instance: "two/1", task: running.remoteTask }]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "result"), "utf8")), [1, 3, 4, 12]);
  t.diagnostic(JSON.stringify({ starts, result: result.kind, receipt: completed.sequence }));
});
