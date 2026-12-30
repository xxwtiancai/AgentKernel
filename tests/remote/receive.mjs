import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { cpus, freemem, totalmem } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { openRemoteInbox } from "agentkernel-scheduler/sqlite";
import { selectEnvironment } from "agentkernel-scheduler/v2";
import { authority, digest, host, open, operation, read, save, sign, target, trials } from "./transfer.mjs";

const [, , run, sdk, transfer, out, issuer] = process.argv;
const receiver = host();
const file = join(transfer, "requests.json");
const { input, jobs, origin, ...request } = open(file, issuer);
assert.equal(request.run, run);
assert.equal(request.sdk, sdk);
assert.notEqual(receiver, origin);
assert.deepEqual(jobs.map(job => job.task), trials);

const sample = () => cpus().reduce(({ idle, total }, cpu) => ({
  idle: idle + cpu.times.idle,
  total: total + Object.values(cpu.times).reduce((a, b) => a + b, 0),
}), { idle: 0, total: 0 });
const before = sample();
await delay(250);
const after = sample();
assert.ok(after.total > before.total);
const sampledAt = Date.now();
const actual = { ...target(run), connected: true, heartbeatUntilMs: sampledAt + 15000,
  tags: ["linux"], capabilities: ["totals-v1"], weight: 1, receivedAt: sampledAt, resources: {
    sampledAt, cpuUtilization: 1 - (after.idle - before.idle) / (after.total - before.total),
    cpuCount: cpus().length, availableMemoryBytes: freemem(), totalMemoryBytes: totalmem(),
  } };
const rows = [];
const witness = event => appendFileSync(join(out, "interruptions.jsonl"), JSON.stringify(event) + "\n", { flush: true });

for (const op of jobs) {
  const name = op.task;
  const trusted = operation(run, name, digest(input));
  assert.deepEqual(op, trusted);
  const facts = { ...trusted, permitted: [target(run)], explicit: target(run), complete: true,
    revision: 2, nowMs: Date.now(), candidates: [actual] };
  const choice = selectEnvironment({ ...op, capabilities: [op.provider] }, facts);
  assert.equal(choice.kind, "selected");
  assert.deepEqual(choice.target, target(run));
  assert.equal(selectEnvironment(op, { ...facts, permitted: [] }).kind, "denied");
  const child = fork(new URL("./worker.mjs", import.meta.url), [run, file, issuer, out, name, receiver],
    { timeout: 20_000, execArgv: [] });
  const stopped = once(child, "exit");
  const fault = name !== "normal";
  let committed;
  try {
    [committed] = await Promise.race([once(child, "message"), stopped]);
    assert.equal(committed?.pid, child.pid);
    const confirms = new DatabaseSync(join(out, name + ".sqlite"));
    try {
      const view = openRemoteInbox(confirms, target(run), () => authority(trusted, 1)).inspect(op);
      assert.equal(view.observation.kind, "report");
      assert.equal(view.observation.remoteTask, committed.task);
      assert.equal(view.digest, committed.digest);
    } finally {
      confirms.close();
    }
    witness({ name, event: "observed-commit", ...committed });
    if (fault) assert.ok(child.kill("SIGKILL"));
    else child.send("return");
    const [exit, signal] = await stopped;
    witness({ name, event: "exit", pid: child.pid, exit, signal });
    assert.deepEqual([exit, signal], fault ? [null, "SIGKILL"] : [0, null]);
    const direct = existsSync(join(out, name + ".direct"));
    assert.equal(direct, !fault);
    const generation = fault ? 2 : 1;
    const db = new DatabaseSync(join(out, name + ".sqlite"));
    try {
      const connect = auth => openRemoteInbox(db, target(run), () => auth);
      const inbox = connect(authority(trusted, generation));
      const message = Buffer.from(input);
      const duplicate = inbox.accept(op, message);
      assert.equal(duplicate.duplicate, true);
      assert.equal(duplicate.task, committed.task);
      assert.equal(inbox.claim(op), undefined);
      assert.throws(() => connect({ ...authority(trusted, generation), authorized: false }).inspect(op));
      assert.throws(() => inbox.accept({ ...op, principal: "foreign" }, message));
      const changed = Buffer.from(input + "extra");
      const altered = { ...trusted, inputDigest: digest(changed) };
      assert.throws(() => connect(authority(altered, generation)).accept(altered, changed));
      assert.throws(() => inbox.accept(op, changed));
      const replacement = { ...trusted, target: { ...trusted.target, pairGeneration: 2 } };
      assert.throws(() => connect(authority(replacement, generation)).accept(replacement, message));
      const { observation, digest: checksum, output } = inbox.inspect(op);
      assert.equal(observation.connectionGeneration, generation);
      assert.equal(observation.remoteTask, committed.task);
      assert.ok(Buffer.from(output).equals(readFileSync(join(out, name + ".csv"))));
      assert.equal(checksum, committed.digest);
      assert.equal(digest(output), checksum);
      if (fault) {
        const old = authority(trusted, 1);
        assert.throws(() => connect(old).accept(op, message));
      }
      const returned = fault ? observation : JSON.parse(read(join(out, name + ".direct")));
      witness({ name, event: fault ? "recovered" : "returned", task: committed.task, generation });
      rows.push({ name, task: committed.task, key: committed.key, output: checksum,
        pid: child.pid, signal, exit, direct, generation, committed: true,
        duplicate: duplicate.duplicate, oldRejected: fault, observation: returned });
    } finally {
      db.close();
    }
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
  }
}
const proof = sign(join(out, "receipts.json"), { receiver, sdk, run, placement: actual,
  request: digest(readFileSync(file)), starts: digest(read(join(out, "starts.jsonl"))),
  interruptions: digest(read(join(out, "interruptions.jsonl"))),
  effects: digest(read(join(out, "effects.jsonl"))), rows });
save(join(out, "receiver.sha256"), proof + "\n");
