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

test("M12.2 a committed acceptance without a claim is executable exactly once on retransmission", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const first = openRemoteInbox(db, target, () => allowed);
  const accepted = first.accept(op, bytes);
  const current = { ...allowed, connectionGeneration: 2 };
  const recovered = openRemoteInbox(db, target, () => current);
  const request = canonical({ version: 1, method: "submit", operation: op, generation: 2, input: bytes.toString("base64") });
  let writes = 0;
  const send = () => serveSshRequest(request, recovered, current, input => {
    writes++;
    return input.slice().reverse();
  });
  const [a, b] = await Promise.all([send(), send()]);
  assert.equal(writes, 1);
  for (const reply of [a, b]) assert.equal(JSON.parse(reply).observation.remoteTask, accepted.task);
  const report = JSON.parse(await send());
  assert.equal(report.observation.kind, "report");
  assert.deepEqual(Buffer.from(report.output, "base64"), Buffer.from(bytes).reverse());
  assert.equal(writes, 1);
  assert.throws(() => first.claim(op));
});

test("M12.5 a connection replaced before first claim cannot use the new connection's grant", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const latest = { ...allowed, connectionGeneration: 2 };
  let authority = allowed;
  const inbox = openRemoteInbox(db, target, () => authority);
  const accept = inbox.accept;
  inbox.accept = (...args) => {
    const receipt = accept(...args);
    authority = latest;
    return receipt;
  };
  const send = (auth, run) => serveSshRequest(canonical({ version: 1, method: "submit", operation: op,
    generation: auth.connectionGeneration, input: bytes.toString("base64") }), inbox, auth, run);
  await assert.rejects(send(allowed, () => assert.fail("stale first claim")), { code: "stale" });
  await assert.rejects(send(allowed, () => assert.fail("stale replay")), { code: "stale" });
  const report = JSON.parse(await send(latest, input => input.slice().reverse()));
  assert.equal(report.observation.kind, "report");
  assert.deepEqual(Buffer.from(report.output, "base64"), Buffer.from(bytes).reverse());
});

test("M12.2 a missing SSH inspection overtakes a paused submit and rejects its old generation", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const latest = { ...allowed, connectionGeneration: 2 };
  const old = openRemoteInbox(db, target, () => allowed);
  const next = openRemoteInbox(db, target, () => latest);
  const packet = { version: 1, method: "submit", operation: op, generation: 1, input: bytes.toString("base64") };
  const resume = Promise.withResolvers();
  const delayed = resume.promise.then(() => serveSshRequest(canonical(packet), old, allowed,
    () => assert.fail("stale request dispatched")));
  const staleQuery = canonical({ version: 1, method: "inspect", operation: op, generation: 1 });
  await assert.rejects(serveSshRequest(staleQuery, next, allowed, () => assert.fail("inspection dispatched")),
    { code: "stale" });
  const first = old.inspect(op).observation;
  const query = canonical({ version: 1, method: "inspect", operation: op, generation: 2 });
  const missing = await serveSshRequest(query, next, latest, () => assert.fail("inspection dispatched"));
  assert.equal(JSON.parse(missing).observation.kind, "missing");
  assert.ok(JSON.parse(missing).observation.sequence > first.sequence);
  resume.resolve();
  await assert.rejects(delayed, { code: "stale" });
  assert.equal(await serveSshRequest(query, next, latest, () => assert.fail("inspection dispatched")), missing);
  const submitted = await serveSshRequest(canonical({ ...packet, generation: 2 }), next, latest,
    input => input.slice().reverse());
  assert.equal(JSON.parse(submitted).observation.kind, "report");
});

test("M12.2 a lost worker after claim without start evidence stays unknown and never restarts", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const first = openRemoteInbox(db, target, () => allowed);
  const { task } = first.accept(op, bytes);
  assert.equal(first.claim(op).task, task);
  const auth = { ...allowed, connectionGeneration: 2 };
  const next = openRemoteInbox(db, target, () => auth);
  const request = canonical({ version: 1, method: "submit", operation: op, generation: 2, input: bytes.toString("base64") });
  const reply = JSON.parse(await serveSshRequest(request, next, auth, () => assert.fail("already claimed")));
  assert.equal(reply.observation.remoteTask, task);
  assert.equal(reply.observation.complete, false);
  assert.equal(reply.output, undefined);
  assert.equal(next.claim(op), undefined);
});

test("M12.2 a live SSH executor can commit after another connection inspects the operation", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const old = openRemoteInbox(db, target, () => allowed);
  const current = { ...allowed, connectionGeneration: 2 };
  const next = openRemoteInbox(db, target, () => current);
  const request = { version: 1, method: "submit", operation: op, generation: 1, input: bytes.toString("base64") };
  const release = Promise.withResolvers();
  const active = Promise.withResolvers();
  const running = serveSshRequest(canonical(request), old, allowed, async (input, task, markStarted) => {
    assert.equal(markStarted(), true);
    active.resolve(task);
    await release.promise;
    return input.slice().reverse();
  });
  const task = await Promise.race([active.promise, running]);
  const replay = async () => JSON.parse(await serveSshRequest(canonical({ ...request, generation: 2 }), next, current,
    () => assert.fail("Repeated execution")));
  const observed = await replay();
  assert.equal(observed.observation.remoteTask, task);
  assert.equal(observed.observation.kind, "running");
  assert.equal(observed.observation.complete, true);
  assert.equal(observed.output, undefined);
  release.resolve();
  await assert.rejects(running, { code: "stale" });
  const recovered = await replay();
  assert.equal(recovered.observation.kind, "report");
  assert.equal(recovered.observation.remoteTask, task);
  assert.deepEqual(Buffer.from(recovered.output, "base64"), Buffer.from(bytes).reverse());
});

test("M12 the observer rejects crossed tasks, extra writes, stale replies and missing barriers", async () => {
  const { judgeRaces } = await import("./judge.mjs");
  const { races, hash } = await import("./work.mjs");
  const value = "paid\t5\t7450\nrefund\t3\t425\n";
  const effects = [];
  const rows = races.map((name, i) => {
    const task = String(i).repeat(32);
    const before = name.startsWith("before-");
    const pid = i * 10 + 2;
    const row = { name, task, pid, uid: 42173 };
    effects.push({ ...row, event: before ? "accepted" : "started" },
      { ...row, event: "observed", pid: pid + 1, generation: 2 },
      { ...row, event: "write", pid: before ? pid + 2 : pid, digest: hash(value) });
    if (!before) effects.push({ ...row, event: "stale" });
    for (const [j, event] of ["reply", "reply", "denied"].entries()) {
      effects.push({ ...row, event, pid: pid + 2 + j, generation: 2 });
    }
    return { name, task, key: hash(name), previous: before ? 3 : 5, final: before ? 5 : 6,
      output: hash(value), observed: before ? "unknown" : "reattach" };
  });
  assert.equal(judgeRaces(rows, effects, () => value).writes, 6);
  for (const change of [
    sample => { sample[1].task = rows[1].task; },
    sample => { sample.splice(1, 1); },
    sample => { sample.push(sample[2]); },
    sample => { sample.at(-5).pid = sample.at(-6).pid; },
    sample => { sample.at(-4).event = "reply"; },
    sample => { sample.at(-3).generation = 1; },
  ]) {
    const corrupted = structuredClone(effects);
    change(corrupted);
    assert.throws(() => judgeRaces(rows, corrupted, () => value));
  }
  assert.throws(() => judgeRaces(rows, effects, () => "paid\t6\t7450\n"));
});
