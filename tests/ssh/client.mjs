import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cpus, freemem, networkInterfaces, totalmem } from "node:os";
import { connectSsh } from "agentkernel-scheduler/ssh";
import { selectEnvironment, trackRemote, reconcileRemote } from "agentkernel-scheduler/v2";
import { authority, hash, operation, scenarios, target } from "./work.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.notEqual(process.getuid(), 0);
assert.deepEqual(Object.keys(networkInterfaces()), ["lo"]);
const [, , dir, log] = process.argv;
const input = readFileSync(new URL("./orders.tsv", import.meta.url));
const endpoint = { address: "127.0.0.1", user: "akjob", port: 22432, target,
  identityFile: join(dir, "client"), knownHostsFile: join(dir, "hosts") };
const first = operation(scenarios[0]);
const send = (spec, op) => connectSsh(spec, () => authority(op, 1)).submit(op, input);
assert.deepEqual(await send({ ...endpoint, knownHostsFile: join(dir, "wrong") }, first), { kind: "unknown" });
for (const changed of [{ attempt: "later" }, { target: { ...target, instance: "other" } },
  { target: { ...target, pairGeneration: 2 } }]) {
  const op = { ...first, ...changed };
  assert.deepEqual(await send({ ...endpoint, target: op.target }, op), { kind: "unknown" });
}
for (const name of scenarios) {
  const op = operation(name);
  const nowMs = Date.now();
  const request = { ...op, capabilities: ["ssh-inbox"] };
  const cpu = cpus();
  const total = cpu.reduce((n, c) => Object.values(c.times).reduce((v, ms) => v + ms, n), 0);
  const busy = 1 - cpu.reduce((n, c) => n + c.times.idle, 0) / total;
  const candidates = [{ ...target, connected: true, tags: [], capabilities: ["ssh-inbox"],
    weight: 1, receivedAt: nowMs, heartbeatUntilMs: nowMs + 10000,
    resources: { sampledAt: nowMs, cpuUtilization: busy, cpuCount: cpu.length,
      availableMemoryBytes: freemem(), totalMemoryBytes: totalmem() } }];
  const placement = selectEnvironment(request, { ...op, explicit: target, revision: 1,
    complete: true, nowMs, candidates, permitted: [target] });
  assert.equal(placement.kind, "selected");
  assert.deepEqual(placement.target, target);
  const initial = trackRemote(op);
  const remote = connectSsh(endpoint, () => authority(op, 1));
  const firstReply = await remote.submit(op, input);
  const interrupted = name !== "normal";
  assert.equal(firstReply.kind, interrupted ? "unknown" : "observed");
  if (!interrupted) assert.equal(reconcileRemote(initial, firstReply.observation, authority(op, 1)).kind, "complete");
  const recovered = connectSsh(endpoint, () => authority(op, 2));
  const receipt = await recovered.inspect(op);
  assert.equal(receipt.kind, "observed");
  const decision = reconcileRemote(initial, receipt.observation, authority(op, 2));
  assert.equal(decision.kind, "complete");
  assert.equal(Buffer.from(receipt.output).toString(), "paid\t5\t7450\nrefund\t3\t425\n");
  assert.equal(receipt.digest, hash(receipt.output));
  if (!interrupted) assert.deepEqual(receipt.output, firstReply.output);
  const again = await recovered.submit(op, input);
  assert.deepEqual(again, receipt);
  assert.equal(reconcileRemote(decision.next, again.observation, authority(op, 2)).kind, "duplicate");
  assert.deepEqual(await remote.inspect(op), { kind: "unknown" });
  appendFileSync(log, JSON.stringify({ name, task: receipt.observation.remoteTask, key: hash(initial.key),
    input: op.inputDigest, output: receipt.digest, first: firstReply.kind, sequence: receipt.observation.sequence,
    reattached: receipt.observation.connectionGeneration, duplicate: true }) + "\n", { flush: true });
}
