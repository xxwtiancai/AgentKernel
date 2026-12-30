import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { canonical } from "agentkernel-scheduler/v2";
import { openRemoteInbox } from "agentkernel-scheduler/sqlite";
import { connectSsh, serveSshRequest } from "agentkernel-scheduler/ssh";

const target = { environmentId: "linux", pairGeneration: 1, instance: "worker" };
const bytes = Buffer.from("take 2\ntake 4\n");
const op = { scope: "one", provider: "sum", project: "food", principal: "sender", session: "reader",
  task: "a", attempt: "1", requestId: "send", target, inputDigest: createHash("sha256").update(bytes).digest("hex") };
const allowed = { operation: op, authorized: true, connectionGeneration: 1, writerFenced: false, retryAuthorized: false };
const endpoint = {
  address: "127.0.0.1", port: 2222, user: "akjob", target,
  identityFile: "/private/ci-key", knownHostsFile: "/private/hosts",
};

test("M12.4 only the host can bind an endpoint and authorize the exact assignment", async () => {
  for (const changed of [
    { address: "other@127.0.0.1" }, { address: "127.0.0.1 -v" }, { address: "127.0.0.256" },
    { user: "root" }, { user: "-V" }, { identityFile: "id" }, { knownHostsFile: "/tmp/path with spaces" },
    { port: 0 }, { timeoutMs: 0 }, { command: "other" },
  ]) assert.throws(() => connectSsh({ ...endpoint, ...changed }, () => allowed));
  const client = connectSsh(endpoint, () => allowed);
  await assert.rejects(client.submit(op, Buffer.from("different")), { code: "invalid" });
  for (const changed of [{ task: "b" }, { scope: "foreign" }, { requestId: "other" },
    { target: { ...target, instance: "replaced" } }, { target: { ...target, pairGeneration: 2 } },
    { command: "untrusted" }]) await assert.rejects(client.inspect({ ...op, ...changed }), { code: "denied" });
  await assert.rejects(connectSsh(endpoint, () => ({ ...allowed, authorized: false })).inspect(op), { code: "denied" });
});

test("M12.2 a bad envelope or replay cannot enter the worker twice", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const inbox = openRemoteInbox(db, target, () => allowed);
  const request = { version: 1, method: "submit", operation: op, generation: 1, input: bytes.toString("base64") };
  let executions = 0;
  const run = async (data, authority = allowed) => JSON.parse(await serveSshRequest(
    canonical(data), inbox, authority, input => {
      executions++;
      const values = Buffer.from(input).toString("utf8").trim().split("\n").map(line => Number(line.slice(5)));
      return Buffer.from(String(values.reduce((n, value) => n + value, 0)));
    }));
  for (const altered of [{ method: "exec" }, { version: 2 }, { command: "exec" }, { generation: 2 },
    { input: "broken" }, { input: "YQ==" }, { operation: { ...op, provider: "other" } },
    { operation: { ...op, target: { ...target, instance: "later" } } }]) {
    await assert.rejects(run({ ...request, ...altered }));
  }
  await assert.rejects(run(request, { ...allowed, authorized: false }));
  assert.equal(executions, 0);
  assert.equal(inbox.inspect(op).observation.kind, "missing");
  const response = await run(request);
  assert.equal(Buffer.from(response.output, "base64").toString(), "6");
  assert.deepEqual(await run(request), response);
  const { input, ...check } = request;
  assert.deepEqual(await run({ ...check, method: "inspect" }), response);
  assert.equal(executions, 1);
});

test("M12 reject equal-count task substitution, repeated execution and a missing interruption", async () => {
  const { judge } = await import("./judge.mjs");
  const { scenarios, hash, operation } = await import("./work.mjs");
  const value = "paid\t5\t7450\nrefund\t3\t425\n";
  const rows = scenarios.map((name, index) => ({
    name, key: hash(name), task: String(index).repeat(32), first: index ? "unknown" : "observed",
    input: operation(name).inputDigest, output: hash(value), reattached: 2, duplicate: true,
  }));
  const effects = Array.from({ length: 3 }, () => ({ uid: 42173, pid: 2, event: "denied" }));
  rows.forEach(({ name, task }, i) => {
    const fields = { name, task, pid: i + 3, uid: 42173, digest: hash(value) };
    effects.push({ ...fields, event: "write" }, { ...fields, event: "committed" });
    if (!i) effects.push({ ...fields, event: "reply", generation: 1 });
    for (const event of ["reply", "reply", "denied"]) effects.push({ ...fields, event, pid: 40, generation: 2 });
  });
  assert.equal(judge(rows, effects, () => value).writes, 4);
  for (const change of [
    sample => sample.pop(),
    sample => { sample[4].task = rows[1].task; },
    sample => { sample[4].event = "write"; },
    sample => { sample.at(-2).uid = 0; },
    sample => { sample.at(-2).pid = sample.at(-5).pid; },
    sample => { sample.at(-1).event = "reply"; },
  ]) {
    const broken = structuredClone(effects);
    change(broken);
    assert.throws(() => judge(rows, broken, () => value));
  }
  assert.throws(() => judge(rows, effects, () => "paid\t6\t7450\n"));
  assert.throws(() => judge(rows.map(r => ({ ...r, first: "observed" })), effects, () => value));
});
