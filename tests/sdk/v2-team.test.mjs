import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createTeam, session, step } from "agentkernel-scheduler/v2";

const options = { timeout: 5000 };

function gate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

test("M01.1 ordinary functions pass structured values without interpreting commands", options, async () => {
  const patch = { kind: "ask", to: "@caller", questionId: "q", text: "literal data" };
  const team = createTeam({ agents: {
    implement: input => ({ ...patch, files: [input] }),
    review: async change => ({ accepted: change.files.length === 1, change }),
  } });
  const first = await team.delegate({ to: "implement", input: "export.js" });
  const second = await team.delegate({ to: "review", input: await first.result() });
  assert.deepEqual(await second.result(), {
    accepted: true, change: { ...patch, files: ["export.js"] },
  });
  assert.deepEqual(team.inbox(), []);
});

test("M01.2 a key identifies a submission across concurrent calls and late lookups", options, async () => {
  const finish = gate();
  const calls = [];
  const team = createTeam({ scope: "editor", agents: {
    edit: async value => { calls.push(value); await finish.promise; return value; },
  } });
  const work = { to: "edit", key: "9007199254740993", input: { path: "样例", rows: [{ id: 0, note: null }] } };
  const copy = { ...work, input: { rows: [{ note: null, id: 0 }], path: "样例" } };
  const [a, b] = await Promise.all([team.delegate(work), team.delegate(copy)]);
  assert.equal(a.id, b.id);
  await assert.rejects(async () => team.delegate({ ...work, input: { path: "other" } }), { code: "conflict" });
  finish.release();
  assert.deepEqual(await b.result(), work.input);
  const late = await team.delegate(copy);
  assert.equal(late.id, a.id);
  assert.deepEqual(await team.handle(a.id).result(), work.input);
  assert.deepEqual(calls, [work.input]);
});

test("M01.2 identical unkeyed requests and keys in other scopes remain independent", options, async () => {
  const calls = [];
  const open = scope => createTeam({ scope, agents: {
    edit: input => { calls.push([scope, input]); return scope + input; },
  } });
  const one = open("a");
  const two = open("b");
  const job = { to: "edit", input: "same" };
  const a = await one.delegate(job);
  const b = await one.delegate(job);
  assert.notEqual(a.id, b.id);
  assert.deepEqual(await Promise.all([a.result(), b.result()]), ["asame", "asame"]);
  const x = await one.delegate({ ...job, key: "shared" });
  const y = await two.delegate({ ...job, key: "shared" });
  assert.deepEqual(await Promise.all([x.result(), y.result()]), ["asame", "bsame"]);
  assert.deepEqual(calls.sort(), [["a", "same"], ["a", "same"], ["a", "same"], ["b", "same"]]);
});

test("M01.2 two progress readers see the same update and one can detach before completion", options, async () => {
  const begin = gate();
  const finish = gate();
  const team = createTeam({ agents: {
    edit: async (input, context) => {
      await begin.promise;
      context.progress({ done: 1 });
      await finish.promise;
      context.progress({ done: 2 });
      return input;
    },
  } });
  const task = await team.delegate({ to: "edit", input: "patch" });
  const first = task.progress()[Symbol.asyncIterator]();
  const second = task.progress()[Symbol.asyncIterator]();
  const pair = Promise.all([first.next(), second.next()]);
  begin.release();
  for (const item of await pair) {
    assert.equal(item.done, false);
    assert.deepEqual(item.value, { done: 1 });
  }
  await first.return();
  const update = second.next();
  finish.release();
  assert.deepEqual((await update).value, { done: 2 });
  assert.equal((await second.next()).done, true);
  assert.equal(await team.handle(task.id).result(), "patch");
});

test("M02.2 two calls to one existing session keep their receiver and separate attempts", options, async () => {
  const first = gate();
  const finish = gate();
  const seen = new Map();
  const reviewer = {
    id: "session",
    async run(input, context) {
      seen.set(input, [context.taskId, context.attemptId, context.grant]);
      if (input === "A") {
        first.release();
        await finish.promise;
      }
      return this.id + input;
    },
  };
  const team = createTeam({ concurrency: 2, agents: { review: session(reviewer) } });
  const a = await team.delegate({ to: "review", input: "A" });
  await first.promise;
  const b = await team.delegate({ to: "review", input: "B" });
  assert.equal(await b.result(), "sessionB");
  finish.release();
  assert.equal(await a.result(), "sessionA");
  assert.equal(seen.get("A")[0], a.id);
  assert.equal(seen.get("B")[0], b.id);
  for (const field of [1, 2]) {
    assert.ok(seen.get("A")[field]);
    assert.ok(seen.get("B")[field]);
    assert.notEqual(seen.get("A")[field], seen.get("B")[field]);
  }
});

test("M01.5 aborting a wait leaves other readers and the business call intact", options, async () => {
  const started = gate();
  const finish = gate();
  const team = createTeam({ agents: {
    work: async (input, context) => { started.release(context.signal); await finish.promise; return input; },
  } });
  const task = await team.delegate({ to: "work", input: 0 });
  const signal = await started.promise;
  const controller = new AbortController();
  const other = task.result();
  const left = assert.rejects(task.result({ signal: controller.signal }), { code: "wait_aborted", taskId: task.id });
  controller.abort();
  await left;
  assert.equal(signal.aborted, false);
  finish.release();
  assert.equal(await other, 0);
});

test("F06 cancellation keeps a slot until exit and a late value cannot unlock dependents", options, async () => {
  const started = gate();
  const stopped = gate();
  const finish = gate();
  const order = [];
  const team = createTeam({ concurrency: 1, agents: {
    worker: async (_, { signal }) => {
      signal.addEventListener("abort", () => stopped.release(), { once: true });
      started.release();
      await finish.promise;
      order.push("exit");
      return "late";
    },
    review: input => { order.push(input); return input; },
  } });
  const work = await team.delegate({ to: "worker", input: "hold" });
  await started.promise;
  const after = await team.delegate({ to: "review", input: "blocked", after: [work.id] });
  const next = await team.delegate({ to: "review", input: "independent" });
  const cancelled = assert.rejects(work.result(), { code: "cancelled", taskId: work.id });
  const request = work.cancel();
  await stopped.promise;
  await nextTurn();
  assert.equal((await team.inspect(work.id)).status, "stopping");
  assert.deepEqual(order, []);
  finish.release();
  await Promise.all([request, cancelled]);
  assert.equal(await next.result(), "independent");
  await assert.rejects(after.result(), { code: "dependency_failed", taskId: after.id });
  assert.deepEqual(order, ["exit", "independent"]);
});

test("R03 an answered parent waits for actual capacity even after repeated replies", options, async () => {
  const busy = gate();
  const finish = gate();
  const turns = [];
  const team = createTeam({ concurrency: 1, agents: {
    lead: step(turn => {
      turns.push(turn.attemptId);
      return turn.answers.q === undefined
        ? { kind: "ask", to: "@caller", questionId: "q", text: "Continue?" }
        : { kind: "done", text: turn.answers.q };
    }),
    check: async () => { busy.release(); await finish.promise; return "checked"; },
  } });
  const parent = await team.delegate({ to: "lead", input: "plan" });
  const other = await team.delegate({ to: "check", input: "test" });
  await busy.promise;
  const [q] = team.inbox();
  assert.equal(q.taskId, parent.id);
  const waiting = await team.inspect(parent.id);
  assert.equal(waiting.status, "waiting");
  assert.ok(waiting.blockers.length);
  await team.reply(q.id, "yes");
  await Promise.all([team.reply(q.id, "yes"), team.reply(q.id, "yes")]);
  await assert.rejects(async () => team.reply(q.id, "no"), { code: "conflict" });
  assert.deepEqual(turns, [q.attemptId]);
  finish.release();
  assert.equal(await other.result(), "checked");
  assert.equal(await parent.result(), "yes");
  assert.deepEqual(turns, [q.attemptId, q.attemptId]);
  assert.deepEqual((await team.inspect(parent.id)).blockers, []);
});

test("R04 same-text questions resolve only by ID and in either order", options, async () => {
  const team = createTeam({ concurrency: 1, agents: {
    ask: step(({ answers, input }) => answers.q === undefined
      ? { kind: "ask", questionId: "q", to: "@caller", text: "Proceed?" }
      : { kind: "done", text: input + answers.q }),
  } });
  const x = await team.delegate({ to: "ask", input: "X" });
  const y = await team.delegate({ to: "ask", input: "Y" });
  for (let i = 0; i < 100 && team.inbox().length < 2; i++) await nextTurn();
  const inbox = team.inbox();
  assert.equal(inbox.length, 2);
  const a = inbox.find(q => q.taskId === x.id);
  const b = inbox.find(q => q.taskId === y.id);
  assert.notEqual(a.id, b.id);
  assert.equal(a.text, b.text);
  await assert.rejects(async () => team.reply("missing", "no"));
  await team.reply(b.id, "yes");
  assert.equal(await y.result(), "Yyes");
  assert.equal((await team.inspect(x.id)).status, "waiting");
  await team.reply(a.id, "no");
  assert.equal(await x.result(), "Xno");
});

test("M01.3 a single slot runs named children and resumes once with their values", options, async () => {
  const attempts = [];
  const inputs = [];
  const team = createTeam({ concurrency: 1, agents: {
    lead: step(turn => {
      attempts.push(turn.attemptId);
      if (turn.answers.patch !== undefined) {
        return { kind: "done", text: turn.answers.patch + "/" + turn.answers.review };
      }
      return { kind: "join", children: {
        review: { to: "work", input: "review", after: ["patch"] },
        patch: { to: "work", input: "implement" },
      } };
    }),
    work: input => { inputs.push(input); return input.toUpperCase(); },
  } });
  const job = await team.delegate({ to: "lead", input: "export" });
  assert.equal(await job.result(), "IMPLEMENT/REVIEW");
  assert.deepEqual(inputs, ["implement", "review"]);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], attempts[1]);
});

test("M01.5 late readers distinguish a failed job from its blocked dependent", options, async () => {
  const calls = [];
  const team = createTeam({ concurrency: 1, agents: {
    broken: () => { throw new Error("bad patch"); },
    check: input => { calls.push(input); return input; },
  } });
  const bad = await team.delegate({ to: "broken", input: "failure" });
  const blocked = await team.delegate({ to: "check", input: "blocked", after: [bad.id] });
  const free = await team.delegate({ to: "check", input: "free" });
  assert.equal(await free.result(), "free");
  await assert.rejects(team.handle(bad.id).result(), { code: "failed", taskId: bad.id });
  await assert.rejects(blocked.result(), { code: "dependency_failed", taskId: blocked.id });
  assert.deepEqual(calls, ["free"]);
});

test("R08 only an authorized step can move control and route a result to the new owner", options, async () => {
  for (const allowed of [true, false]) {
    const delivered = [];
    const team = createTeam({
      allowHandoff: ({ from, to, epoch, target }) => allowed &&
        from === "@caller" && to === "lead" && epoch === 0 && target === "review",
      agents: {
        review: step(() => ({ kind: "handoff", to: "lead", then: { kind: "done", text: "ready" } })),
        lead: value => { delivered.push(value); return "read"; },
      },
    });
    const task = await team.delegate({ to: "review", input: "patch" });
    if (allowed) assert.equal(await task.result(), "ready");
    else await assert.rejects(task.result(), { code: "failed" });
    await nextTurn();
    assert.equal(team.inspect(task.id).owner, allowed ? "lead" : "@caller");
    assert.equal(team.inspect(task.id).epoch, allowed ? 1 : 0);
    assert.deepEqual(delivered, allowed ? ["ready"] : []);
  }
});

test("R04 unrelated notes and busy status cannot settle either same-text question", options, async () => {
  const team = createTeam({ agents: {
    ask: step(({ answers, input }) => answers.q === undefined
      ? { kind: "ask", questionId: "q", to: "@caller", text: "Proceed?" }
      : { kind: "done", text: input + answers.q }),
  } });
  const x = await team.delegate({ to: "ask", input: "X" });
  const y = await team.delegate({ to: "ask", input: "Y" });
  await nextTurn();
  const [q1, q2] = team.inbox();
  await team.send({ to: "ask", text: "busy" });
  await assert.rejects(team.reply(undefined, "yes"));
  assert.deepEqual(team.inbox(), [q1, q2]);
  await team.reply(q2.id, "2");
  await team.send({ to: "ask", text: "unrelated" });
  assert.equal(await y.result(), "Y2");
  assert.equal(team.status(x.id), "waiting");
  await team.reply(q1.id, "1");
  assert.equal(await x.result(), "X1");
});
