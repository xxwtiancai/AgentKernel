import assert from "node:assert/strict";
import test from "node:test";
import { createTeam, run, session } from "agentkernel-scheduler/v2";

test("M02.2 concurrent observers share the same bounded retry budget, including after exhaustion", async () => {
  const attempts = [];
  const team = createTeam({ agents: {
    edit: (input, { taskId, attemptId, grant }) => {
      attempts.push({ taskId, attemptId, grant });
      throw new Error(input);
    },
  } });
  const job = { to: "edit", input: "permanent", key: "patch", retries: 1 };
  const execute = () => assert.rejects(run(team, job), { code: "failed" });
  await Promise.all([execute(), execute()]);
  await execute();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].taskId, attempts[1].taskId);
  assert.notEqual(attempts[0].attemptId, attempts[1].attemptId);
  assert.notEqual(attempts[0].grant, attempts[1].grant);
  assert.equal(team.inspect(attempts[0].taskId).attempts.length, 2);
});

test("M01.2 intermediate failure neither ends progress nor permanently blocks a dependent", async () => {
  const inputs = [];
  const team = createTeam({ agents: {
    source: (value, ctx) => {
      inputs.push(value);
      ctx.progress(inputs.length);
      if (inputs.length === 1) throw new Error("temporary");
      return value;
    },
    check: value => value,
  } });
  const job = { to: "source", key: "first", input: "patch" };
  const pending = run(team, { ...job, retries: 1 });
  const handle = await team.delegate(job);
  const check = await team.delegate({ to: "check", input: "review", after: [handle.id] });
  const progress = [];
  for await (const update of handle.progress()) progress.push(update);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(await check.result(), "review");
  assert.equal(await pending, "patch");
});

test("M01.3 losing the session response is not evidence of a failed business effect", async () => {
  const writes = [];
  const team = createTeam({ agents: {
    write: session({ id: "one", async run(input) {
      writes.push(input);
      throw new Error("connection lost after send");
    } }),
  } });
  await assert.rejects(run(team, { to: "write", input: "version", retries: 2 }));
  assert.deepEqual(writes, ["version"]);
});
