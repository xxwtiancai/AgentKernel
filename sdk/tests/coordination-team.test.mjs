import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createTeam } from "agentkernel-scheduler/coordination";

const options = { timeout: 5000 };
const done = text => ({ kind: "done", text });

function gate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

// The public inbox is a snapshot, not a stream. Yield until the question is posted.
async function questions(team, count) {
  for (let i = 0; i < 100; i++) {
    const pending = team.inbox();
    if (pending.length === count) return pending;
    await nextTurn();
  }
  assert.fail(`Expected ${count} pending questions, got ${team.inbox().length}`);
}

test("review waits for both prerequisites, even after a progress note", options, async () => {
  const started = gate();
  const finish = gate();
  const calls = [];
  const team = createTeam({
    concurrency: 2,
    agents: {
      code: async () => { started.release(); await finish.promise; return done("patch"); },
      tests: async () => done("tests"),
      review: async t => { calls.push(t.input); return done("approved"); },
    },
  });
  const code = await team.delegate({ to: "code", input: "fix" });
  await started.promise;
  const tests = await team.delegate({ to: "tests", input: "cover" });
  const review = await team.delegate({ to: "review", input: "both", after: [code.id, tests.id] });
  await tests.result();
  await team.send({ to: "review", text: "90% complete" });
  assert.equal(team.status(review.id), "blocked");
  assert.deepEqual(calls, []);
  finish.release();
  assert.equal(await review.result(), "approved");
  assert.deepEqual(calls, ["both"]);
});

test("one slot runs both children before resuming the original attempt once", options, async () => {
  const turns = [];
  const children = [];
  const team = createTeam({
    concurrency: 1,
    agents: {
      lead: async t => {
        turns.push([t.taskId, t.attemptId]);
        if (turns.length === 1) {
          return { kind: "join", children: {
            left: { to: "worker", input: "A" },
            right: { to: "worker", input: "B" },
          } };
        }
        return done(t.answers.left + t.answers.right);
      },
      worker: async t => { children.push(t.input); return done(t.input); },
    },
  });
  const parent = await team.delegate({ to: "lead", input: "compare" });
  assert.equal(await parent.result(), "AB");
  assert.deepEqual(children.sort(), ["A", "B"]);
  assert.equal(turns.length, 2);
  assert.equal(turns[0][0], parent.id);
  assert.ok(turns[0][1]);
  assert.deepEqual(turns[1], turns[0]);
});

test("a child depending on its waiting parent rejects the entire join", options, async () => {
  const starts = [];
  const team = createTeam({
    concurrency: 1,
    agents: {
      parent: async t => ({ kind: "join", children: {
        valid: { to: "leaf", input: "should not start" },
        cycle: { to: "leaf", input: "cycle", after: [t.taskId] },
      } }),
      leaf: async t => { starts.push(t.input); return done(t.input); },
    },
  });
  const parent = await team.delegate({ to: "parent", input: "" });
  await assert.rejects(parent.result(), { taskId: parent.id });
  const next = await team.delegate({ to: "leaf", input: "unrelated" });
  assert.equal(await next.result(), "unrelated");
  assert.deepEqual(starts, ["unrelated"]);
});

test("two attempts can use the same local question name with one reviewer and one slot", options, async () => {
  const ids = new Set();
  const team = createTeam({
    concurrency: 1,
    agents: {
      lead: async t => t.answers.review === undefined
        ? { kind: "ask", to: "reviewer", questionId: "review", text: t.input }
        : done(t.answers.review),
      reviewer: async t => {
        assert.equal(t.question.from, "lead");
        assert.ok(t.question.id);
        ids.add(t.question.id);
        return done("checked " + t.input);
      },
    },
  });
  const tasks = await Promise.all(["A", "B"].map(input => team.delegate({ to: "lead", input })));
  assert.deepEqual(await Promise.all(tasks.map(t => t.result())), ["checked A", "checked B"]);
  assert.equal(ids.size, 2);
});

test("identical caller questions resolve independently in reverse order, despite notes", options, async () => {
  const resumed = [];
  const team = createTeam({
    concurrency: 2,
    agents: {
      reviewer: async t => {
        if (t.answers.approval === undefined) {
          return { kind: "ask", to: "@caller", questionId: "approval", text: "Proceed?" };
        }
        resumed.push(t.input);
        return done(t.input + " " + t.answers.approval);
      },
    },
  });
  const a = await team.delegate({ to: "reviewer", input: "A" });
  const [first] = await questions(team, 1);
  const b = await team.delegate({ to: "reviewer", input: "B" });
  const inbox = await questions(team, 2);
  const second = inbox.find(q => q.id !== first.id);
  assert.ok(second);
  assert.ok(inbox.every(q => q.text === "Proceed?" && q.from === "reviewer"));
  await team.send({ to: "reviewer", text: "unrelated" });
  await team.reply(second.id, "yes");
  assert.equal(await b.result(), "B yes");
  assert.equal(team.status(a.id), "waiting");
  await team.reply(first.id, "no");
  assert.equal(await a.result(), "A no");
  assert.deepEqual(resumed, ["B", "A"]);
  assert.equal(team.inbox().length, 0);
});

test("an application cannot answer a question directed to an agent", options, async () => {
  const started = gate();
  const finish = gate();
  const team = createTeam({
    concurrency: 1,
    agents: {
      lead: async t => t.answers.q === undefined
        ? { kind: "ask", to: "reviewer", questionId: "q", text: t.input }
        : done(t.answers.q),
      reviewer: async t => { started.release(t.question.id); await finish.promise; return done("real"); },
    },
  });
  const task = await team.delegate({ to: "lead", input: "verify" });
  const questionId = await started.promise;
  await assert.rejects(async () => team.reply(questionId, "forged"));
  finish.release();
  assert.equal(await task.result(), "real");
});

test("aborting one result wait leaves the worker and other waiters alone", options, async () => {
  const started = gate();
  const finish = gate();
  const team = createTeam({
    concurrency: 1,
    agents: { worker: async t => { started.release(t.signal); await finish.promise; return done("ok"); } },
  });
  const task = await team.delegate({ to: "worker", input: "work" });
  const signal = await started.promise;
  const controller = new AbortController();
  const other = task.result();
  const rejected = assert.rejects(task.result({ signal: controller.signal }),
    { code: "wait_aborted", taskId: task.id });
  controller.abort();
  await rejected;
  assert.equal(signal.aborted, false);
  finish.release();
  assert.equal(await other, "ok");
  assert.equal(await task.result(), "ok");
});

test("a cancelled queued task never starts or unlocks its dependent", options, async () => {
  const started = gate();
  const finish = gate();
  const calls = [];
  const team = createTeam({
    concurrency: 1,
    agents: {
      worker: async t => {
        calls.push(t.input);
        if (t.input === "first") { started.release(); await finish.promise; }
        return done(t.input);
      },
    },
  });
  const first = await team.delegate({ to: "worker", input: "first" });
  await started.promise;
  const queued = await team.delegate({ to: "worker", input: "queued" });
  const after = await team.delegate({ to: "worker", input: "after", after: [queued.id] });
  await queued.cancel();
  await assert.rejects(queued.result(), { code: "cancelled", taskId: queued.id });
  await assert.rejects(after.result(), { code: "dependency_failed", taskId: after.id });
  finish.release();
  assert.equal(await first.result(), "first");
  assert.deepEqual(calls, ["first"]);
});

test("a failed child rejects the waiting parent without re-entering it", options, async () => {
  let turns = 0;
  const team = createTeam({
    concurrency: 1,
    agents: {
      parent: async () => {
        turns++;
        return { kind: "join", children: { check: { to: "broken", input: "test" } } };
      },
      broken: async () => { throw new Error("worker error"); },
    },
  });
  const parent = await team.delegate({ to: "parent", input: "review" });
  await assert.rejects(parent.result(), { code: "dependency_failed", taskId: parent.id });
  assert.equal(turns, 1);
});
