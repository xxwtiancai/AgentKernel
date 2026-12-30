import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createTeam, run, workflow } from "agentkernel-scheduler/v2";

const options = { timeout: 5000 };

function barrier() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return { wait, open };
}

test("B0 series passes the actual result to the reviewer and preserves the original error", options, async () => {
  const calls = [];
  const team = createTeam({ concurrency: 1, agents: {
    implement: text => { calls.push(["implement", text]); return JSON.parse(text); },
    review: value => { calls.push(["review", value]); return value.title.trim(); },
  } });
  const serial = input => ({ series: [{ to: "implement", input }, { to: "review" }] });
  const input = '{"title":"  空列 " }';
  assert.equal(await run(team, serial(input)), "空列");
  await assert.rejects(run(team, serial("{")), error =>
    error.code === "failed" && error.cause instanceof SyntaxError);
  assert.deepEqual(calls, [["implement", input], ["review", { title: "  空列 " }], ["implement", "{"]]);
});

test("M01.3 keyed series resumes completed steps on the same team", options, async () => {
  const calls = [];
  const team = createTeam({ agents: {
    edit: input => { calls.push(input); return input + "!"; },
  } });
  const source = { series: [{ to: "edit", input: "start", key: "a" }, { to: "edit", key: "b" }] };
  const plan = workflow(source);
  source.series[0].input = "changed";
  assert.equal(await run(team, plan), "start!!");
  assert.equal(await run(team, plan), "start!!");
  await assert.rejects(run(team, source), { code: "conflict" });
  assert.deepEqual(calls, ["start", "start!"]);
});

test("M01.3 parallel reports keep their names on reverse completion", options, async () => {
  const late = barrier();
  const order = [];
  const team = createTeam({ concurrency: 2, agents: {
    check: async input => {
      if (input === "first") await late.wait;
      else late.open();
      order.push(input);
      return input.toUpperCase();
    },
  } });
  const result = await run(team, { parallel: {
    code: { to: "check", input: "first" },
    tests: { to: "check", input: "second" },
  } });
  assert.deepEqual(order, ["second", "first"]);
  assert.deepEqual(result, { code: "FIRST", tests: "SECOND" });
});

test("M01.3 map bounds outstanding jobs and keeps input order", options, async () => {
  const both = barrier();
  const wait = [barrier(), barrier(), barrier()];
  const calls = [];
  const team = createTeam({ concurrency: 3, agents: {
    read: async index => {
      calls.push(index);
      if (calls.length === 2) both.open();
      await wait[index].wait;
      return index * 2;
    },
  } });
  const map = [0, 1, 2].map(input => ({ to: "read", input }));
  const pending = run(team, { map, limit: 2 });
  await both.wait;
  await nextTurn();
  assert.deepEqual(calls, [0, 1]);
  wait[1].open();
  await nextTurn();
  assert.deepEqual(calls, [0, 1, 2]);
  wait[2].open();
  wait[0].open();
  assert.deepEqual(await pending, [0, 2, 4]);
});

test("M01.3 bounded retries only repeat the failed branch", options, async () => {
  const calls = [];
  const team = createTeam({ concurrency: 1, agents: {
    edit: (input, ctx) => {
      calls.push([input, ctx.attemptId]);
      if (input === "flaky" && calls.length === 2) throw new Error("temporary");
      if (input === "fatal") throw new Error("permanent");
      return input;
    },
  } });
  const plan = { parallel: {
    once: { to: "edit", input: "stable", key: "one" },
    twice: { to: "edit", input: "flaky", key: "two", retries: 1 },
  } };
  assert.deepEqual(await run(team, plan), { once: "stable", twice: "flaky" });
  assert.deepEqual(await run(team, plan), { once: "stable", twice: "flaky" });
  assert.deepEqual(calls.map(([text]) => text), ["stable", "flaky", "flaky"]);
  assert.notEqual(calls[1][1], calls[2][1]);
  await assert.rejects(run(team, { to: "edit", input: "fatal" }), { code: "failed" });
  assert.equal(calls.length, 4);
  await assert.rejects(run(team, { to: "edit", input: "fatal", retries: 2 }), { code: "failed" });
  assert.equal(calls.length, 7);
});

test("M01.3 a missing remote outcome is never retried as a failed business step", options, async () => {
  const calls = [];
  const team = createTeam({ agents: {
    send: reason => {
      calls.push(reason);
      throw Object.assign(new Error("Unconfirmed send"), { code: reason });
    },
  } });
  const reasons = ["uncertain", "timeout", "ETIMEDOUT"];
  for (const input of reasons) {
    await assert.rejects(run(team, { to: "send", input, retries: 2 }), error => error.cause.code === input);
  }
  assert.deepEqual(calls, reasons);
});

for (const mode of ["timeout", "cancelled"]) {
  test("M01.3 " + mode + " stops work without a retry or early slot reuse", options, async () => {
    const started = barrier();
    const finish = barrier();
    const stopped = barrier();
    const calls = [];
    const team = createTeam({ concurrency: 1, agents: {
      work: async (input, { signal }) => {
        calls.push(input);
        if (input === "slow") {
          signal.addEventListener("abort", stopped.open, { once: true });
          started.open();
          await finish.wait;
        }
        return input;
      },
    } });
    const controller = new AbortController();
    const pending = run(team, { series: [{ to: "work", input: "slow", retries: 2 }, { to: "work" }] },
      mode === "timeout" ? { timeoutMs: 25 } : { signal: controller.signal });
    const rejection = assert.rejects(pending, { code: mode });
    await started.wait;
    if (mode === "cancelled") controller.abort();
    await stopped.wait;
    const free = run(team, { to: "work", input: "free" });
    await nextTurn();
    assert.deepEqual(calls, ["slow"]);
    finish.open();
    await rejection;
    assert.equal(await free, "free");
    assert.deepEqual(calls, ["slow", "free"]);
  });
}

test("M01.3 malformed definitions and pre-cancelled runs do not start work", options, async () => {
  const calls = [];
  const team = createTeam({ agents: { edit: input => { calls.push(input); return input; } } });
  const job = { to: "edit", input: "code" };
  for (const bad of [
    { series: [] }, { series: [job, { to: "" }] }, { ...job, parallel: {} },
    { map: [job], limit: 0 }, { parallel: { good: job, invalid: { ...job, retries: -1 } } },
  ]) assert.throws(() => workflow(bad));
  await assert.rejects(run(team, job, { signal: AbortSignal.abort() }), { code: "cancelled" });
  await assert.rejects(run(team, job, { timeoutMs: 0 }), RangeError);
  assert.deepEqual(calls, []);
});
