import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTeam, session } from "agentkernel-scheduler/v2";
import { createProcessSession } from "agentkernel-scheduler/process";

const worker = fileURLToPath(new URL("./process-agent.mjs", import.meta.url));
const literal = "tool name ' \"; $(touch escaped) *";
const input = { label: "测试\n\u0003 $HOME", values: [7, 4, 3] };
const context = () => ({
  scope: "project", sessionId: "billing", taskId: "job", rootTaskId: "root",
  attemptId: "attempt", grant: "permit", notes: [], progress() {}, signal: new AbortController().signal,
});

function fixture(t, mode = "compute", options = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "agentkernel-process-"));
  const args = [worker, mode, literal];
  const env = { LANG: "C.UTF-8" };
  const client = createProcessSession({ id: "billing", command: process.execPath, cwd, args, env, ...options });
  args.pop();
  env.LANG = "changed";
  t.after(async () => {
    await client.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const journal = () => readFileSync(join(cwd, "events.jsonl"), "utf8").trimEnd().split("\n").map(JSON.parse);
  return { cwd, client, journal };
}

for (const transport of ["pipe", "terminal"]) {
  test("M10.3 " + transport + " carries one bound computation and progress through the installed session", async t => {
    const { cwd, client, journal } = fixture(t, "compute", { transport });
    const team = createTeam({ agents: { product: session(client) } });
    const job = await team.delegate({ to: "product", input, key: "invoice" });
    const duplicate = await team.delegate({ to: "product", input, key: "invoice" });
    assert.equal(duplicate.id, job.id);
    const result = await job.result();
    assert.deepEqual(result, { product: 84, input: input.label, arg: literal, cwd,
      tty: transport === "terminal", locale: "C.UTF-8", inherited: false });
    assert.deepEqual(await Array.fromAsync(job.progress()), [{ count: 3 }]);
    assert.equal(existsSync(join(cwd, "escaped")), false);
    const records = journal();
    assert.equal(records.length, 1);
    const [{ binding, pid }] = records;
    assert.equal(binding.taskId, job.id);
    assert.equal(binding.sessionId, "billing");
    const receipt = client.inspect(binding.grant);
    if (transport === "pipe") assert.equal(receipt.pid, pid);
    else assert.ok(receipt.pid > 0 && receipt.pid !== pid);
    assert.equal(receipt.status, "succeeded");
    assert.equal(receipt.exit.code, 0);
    assert.deepEqual(receipt.binding, binding);
    team.close();
  });

  test("M10.4 " + transport + " rejects echoed input as a business result", async t => {
    const { client } = fixture(t, "echo", { transport });
    const team = createTeam({ agents: { worker: session(client) } });
    const task = await team.delegate({ to: "worker", input, retries: 2 });
    await assert.rejects(task.result(), { code: "uncertain" });
    const [attempt] = team.inspect(task.id).attempts;
    assert.ok(attempt.grant);
    assert.equal(client.inspect(attempt.grant).status, "unknown");
  });
}

test("M10.4 a ticket is replayable once and cannot authorize another task or another payload", async t => {
  const { client, journal } = fixture(t);
  const operation = context();
  const one = client.run(input, operation);
  const again = client.run(input, operation);
  assert.deepEqual(await one, await again);
  for (const change of [{ taskId: "other" }, { sessionId: "other" }, { attemptId: "other" }, { grant: "other" }]) {
    await assert.rejects(client.run(input, { ...operation, ...change }), { code: "conflict" });
  }
  await assert.rejects(client.run({ values: [] }, operation), { code: "conflict" });
  const replay = await client.run(input, operation);
  assert.equal(replay.product, 84);
  assert.equal(journal().length, 1);
  const other = await client.run({ ...input, values: [3, 2] },
    { ...operation, taskId: "two", attemptId: "second", grant: "second" });
  assert.equal(other.product, 6);
  assert.equal(journal().length, 2);
  assert.notEqual(journal()[0].binding.requestId, journal()[1].binding.requestId);
});

for (const mode of ["foreign", "repeat", "lost", "large", "late", "failed"]) {
  test("M10.3 process " + mode + " preserves the bound exit evidence", async t => {
    const { client, journal } = fixture(t, mode, { maxOutputBytes: 1024 });
    const job = context();
    await assert.rejects(client.run(input, job), { code: mode === "failed" ? "failed" : "uncertain" });
    const receipt = client.inspect(job.grant);
    assert.equal(receipt.status, mode === "failed" ? "failed" : "unknown");
    assert.equal(receipt.pid, journal()[0].pid);
    if (mode === "large") assert.equal(receipt.reason, "output_limit");
    if (mode === "late") assert.equal(receipt.exit.code, 3);
    if (mode === "lost") assert.equal(receipt.exit.code, 0);
  });
}

test("M09.4 cancel waits for the live process to exit before another worker gets the slot", async t => {
  const { client, journal } = fixture(t, "hold");
  const team = createTeam({ agents: { process: session(client), other: () => journal().at(-1).event } });
  const job = await team.delegate({ to: "process", input });
  const progress = job.progress()[Symbol.asyncIterator]();
  assert.equal((await progress.next()).value, "started");
  const next = await team.delegate({ to: "other", input: null });
  const cancelled = assert.rejects(job.result(), { code: "cancelled" });
  await job.cancel();
  await cancelled;
  assert.equal(await next.result(), "signal");
  const receipt = client.inspect(journal()[0].binding.grant);
  assert.equal(receipt.status, "stopped");
  assert.deepEqual(receipt.exit, { code: 0, signal: null });
  team.close();
});

test("M10.3 uncooperative direct process is reaped after the grace period", async t => {
  const { client } = fixture(t, "ignore", { graceMs: 300 });
  const task = context();
  const live = Promise.withResolvers();
  task.progress = live.resolve;
  const result = assert.rejects(client.run(input, task), { code: "uncertain" });
  await live.promise;
  await client.close();
  await result;
  const receipt = client.inspect(task.grant);
  assert.equal(receipt.exit.signal, "SIGKILL");
  assert.equal(receipt.status, "unknown");
  await assert.rejects(client.run(input, { ...task, grant: "new", attemptId: "new" }), { code: "closed" });
});

test("M10.3 a deadline kills the direct process but does not authorize replay", async t => {
  const { client, journal } = fixture(t, "hold", { timeoutMs: 1500 });
  const task = context();
  await assert.rejects(client.run(input, task), { code: "uncertain" });
  await assert.rejects(client.run(input, task), { code: "uncertain" });
  const receipt = client.inspect(task.grant);
  assert.equal(receipt.status, "unknown");
  assert.equal(receipt.reason, "timeout");
  assert.ok(receipt.exit);
  assert.equal(journal().filter(e => e.event === "start").length, 1);
});

test("M10.3 a missing trusted executable has no live PID and can be distinguished from a lost result", async t => {
  const { cwd } = fixture(t);
  const client = createProcessSession({ id: "billing", cwd, command: join(cwd, "absent") });
  const task = context();
  await assert.rejects(client.run(input, task), { code: "failed" });
  assert.equal(client.inspect(task.grant).status, "failed");
  assert.equal(client.inspect(task.grant).pid, null);
  await client.close();
});

test("Process command, fixed args, environment, time, and PTY line bounds are checked before a launch", async t => {
  const { cwd, client } = fixture(t, "compute", { transport: "terminal" });
  for (const invalid of [{ cwd: "." }, { command: "node" }, { args: ["x\0y"] },
    { env: { NODE_OPTIONS: "--require=./boot" } }, { env: { HOME: "/tmp" } }, { timeoutMs: 0 },
    { transport: "shell" }, { maxOutputBytes: -1 }]) {
    assert.throws(() => createProcessSession({ id: "session", command: process.execPath, cwd, ...invalid }));
  }
  await assert.rejects(client.run("x".repeat(4096), context()), { code: "failed" });
  assert.equal(existsSync(join(cwd, "events.jsonl")), false);
});
