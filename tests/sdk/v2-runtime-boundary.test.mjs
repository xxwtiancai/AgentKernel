import assert from "node:assert/strict";
import test from "node:test";
import { createTeam, run, session, step } from "agentkernel-scheduler/v2";

const options = { timeout: 5000 };

function barrier() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

test("M02.2 retry preserves the keyed task and replaces only its attempt and grant", options, async () => {
  const attempts = [];
  const team = createTeam({ agents: {
    edit: (input, { taskId, attemptId, grant }) => {
      attempts.push({ taskId, attemptId, grant });
      if (attempts.length === 1) throw new Error("retry allowed");
      return input.toUpperCase();
    },
  } });
  const job = { key: "patch-1", to: "edit", input: "fix" };
  assert.equal(await run(team, { ...job, retries: 1 }), "FIX");
  assert.equal(attempts.length, 2);
  assert.equal(attempts[1].taskId, attempts[0].taskId);
  assert.notEqual(attempts[1].attemptId, attempts[0].attemptId);
  assert.notEqual(attempts[1].grant, attempts[0].grant);
  const replay = await team.delegate(job);
  assert.equal(replay.id, attempts[0].taskId);
  assert.equal(await replay.result(), "FIX");
  assert.equal(attempts.length, 2);
});

test("M01.3 failure to encode a completed result cannot authorize a second business write", options, async () => {
  const writes = [];
  const team = createTeam({ agents: {
    write: input => {
      writes.push(input);
      return { serial: 1n };
    },
  } });
  await assert.rejects(run(team, { to: "write", input: "invoice", retries: 1 }));
  assert.deepEqual(writes, ["invoice"]);
});

test("M02.5 a session reassigned during an operation cannot settle it for the next occupant", options, async () => {
  const entered = barrier();
  const finish = barrier();
  const deliveries = [];
  const client = {
    id: "original",
    async run() {
      entered.release();
      await finish.wait;
      return this.id;
    },
  };
  const team = createTeam({ agents: {
    remote: session(client),
    consume: value => { deliveries.push(value); return value; },
  } });
  const job = run(team, { series: [{ to: "remote", input: "report" }, { to: "consume" }] });
  await entered.wait;
  client.id = "replacement";
  finish.release();
  await assert.rejects(job);
  assert.deepEqual(deliveries, []);
});

test("M01.1 explicitly requesting an unsupported store cannot silently fall back to memory", () => {
  assert.throws(() => createTeam({ agents: { edit: text => text }, store: { kind: "missing" } }));
});

test("F05 depth limit rejects nested work and releases the sole slot for independent work", options, async () => {
  const calls = [];
  const team = createTeam({ concurrency: 1, maxDepth: 0, agents: {
    lead: step(({ input }) => ({ kind: "join", children: { edit: { to: "edit", input } } })),
    edit: value => { calls.push(value); return value; },
  } });
  const blocked = await team.delegate({ to: "lead", input: "nested" });
  const free = await team.delegate({ to: "edit", input: "independent" });
  await assert.rejects(blocked.result(), { code: "failed", taskId: blocked.id });
  assert.equal(await free.result(), "independent");
  assert.deepEqual(calls, ["independent"]);
});

test("M01.5 detaching a pending progress reader leaves the other reader and result active", options, async () => {
  const finish = barrier();
  const team = createTeam({ agents: {
    edit: async (input, ctx) => {
      await finish.wait;
      ctx.progress({ reads: 1 });
      return input;
    },
  } });
  const handle = await team.delegate({ to: "edit", input: "record" });
  const first = handle.progress()[Symbol.asyncIterator]();
  const second = handle.progress()[Symbol.asyncIterator]();
  const pending = first.next();
  const other = second.next();
  await first.return();
  assert.equal((await pending).done, true);
  finish.release();
  assert.deepEqual((await other).value, { reads: 1 });
  assert.equal(await handle.result(), "record");
  assert.equal((await second.next()).done, true);
});

test("M01.5 losing session evidence remains uncertain to every observer", options, async () => {
  const team = createTeam({ agents: {
    send: session({ id: "S", run() { throw new Error("disconnected after delivery"); } }),
  } });
  const task = await team.delegate({ to: "send", input: "review", key: "same" });
  await assert.rejects(task.result(), { code: "uncertain" });
  const view = team.inspect(task.id);
  assert.equal(view.status, "uncertain");
  assert.equal(view.next, "reconcile");
  assert.ok(view.attempts[0].grant);
  await assert.rejects(team.handle(task.id).result(), { code: "uncertain" });
});

test("M01.5 confirmed session evidence resolves the original attempt without resending it", options, async () => {
  const sent = [];
  const team = createTeam({ concurrency: 1, agents: {
    send: session({ id: "S", run(input) { sent.push(input); throw new Error("lost response"); } }),
    other: input => input,
  } });
  const task = await team.delegate({ to: "send", input: "invoice", key: "invoice" });
  await assert.rejects(task.result(), { code: "uncertain" });
  const queued = await team.delegate({ to: "other", input: 1 });
  const [{ id: attemptId, grant }] = team.inspect(task.id).attempts;
  const proof = { taskId: task.id, attemptId, grant, outcome: "succeeded", value: { receipt: 42 } };
  assert.throws(() => team.reconcile({ ...proof, grant: "old" }));
  assert.equal(team.status(queued.id), "ready");
  team.reconcile(proof);
  assert.deepEqual(await task.result(), { receipt: 42 });
  assert.equal(await queued.result(), 1);
  assert.deepEqual(sent, ["invoice"]);
  assert.throws(() => team.reconcile({ ...proof, value: { receipt: 43 } }));
  assert.deepEqual(await task.result(), { receipt: 42 });
});

test("F06 stop after disconnection retains capacity until confirmed exit", options, async () => {
  const invoked = [];
  const team = createTeam({ agents: {
    remote: session({ id: "S", run() { throw new Error("lost response"); } }),
    ready: value => { invoked.push(value); return value; },
  } });
  const task = await team.delegate({ to: "remote", input: "upload" });
  await assert.rejects(task.result(), { code: "uncertain" });
  const next = await team.delegate({ to: "ready", input: "next" });
  const [{ id: attemptId, grant }] = team.inspect(task.id).attempts;
  await task.cancel();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(invoked, []);
  const proof = { taskId: task.id, attemptId, grant, outcome: "stopped" };
  assert.throws(() => team.reconcile({ ...proof, grant: "old" }));
  team.reconcile(proof);
  await assert.rejects(task.result(), { code: "cancelled" });
  assert.equal(await next.result(), "next");
  assert.deepEqual(invoked, ["next"]);
});
