import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { canonical, createTeam, decodeEvent, step } from "agentkernel-scheduler/v2";
import { sqlite } from "agentkernel-scheduler/sqlite";

const trace = JSON.parse(readFileSync(new URL("./trace.json", import.meta.url), "utf8"));
const observed = { callbacks: [], replyOrder: [] };
const identities = new Map();
const agents = {
  fail: () => { throw new Error("broken"); },
  split: step(() => ({ kind: "join", children: trace.failingJoin })),
  park: step(() => ({ kind: "ask", questionId: "q", text: "Cancel?", to: "@caller" })),
  ask: step(turn => {
    if (turn.answers.q === undefined) {
      identities.set(turn.taskId, { attempt: turn.attemptId, grant: turn.grant });
      observed.callbacks.push(turn.input);
      return { kind: "ask", questionId: "q", text: trace.question, to: "@caller" };
    }
    const old = identities.get(turn.taskId);
    assert.equal(turn.attemptId, old.attempt);
    assert.notEqual(turn.grant, old.grant);
    const text = turn.input + "/" + turn.answers.q;
    observed.callbacks.push(text);
    return { kind: "done", text };
  }),
  lead: step(({ answers }) => answers.a !== undefined
    ? { kind: "done", text: answers.a + "/" + answers.b }
    : { kind: "join", children: {
      b: { to: "work", input: "test", after: ["a"] }, a: { to: "work", input: "compile" },
    } }),
  work: text => { observed.callbacks.push(text); return text.toUpperCase(); },
};
const root = mkdtempSync(join(tmpdir(), "js-trace-"));
const open = () => createTeam({ agents, scope: trace.scope, concurrency: 1, store: sqlite(join(root, "steps.db")) });
let team = open();
try {
  const ids = [];
  for (const job of trace.jobs) ids.push((await team.delegate({ to: "ask", ...job })).id);
  for (let i = 0; i < 100 && team.inbox().length < 2; i++) await nextTurn();
  const inbox = team.inbox();
  observed.pending = ids.map(key => team.inspect(key).status);
  assert.deepEqual(inbox.map(q => q.taskId), ids);
  assert.notEqual(inbox[0].id, inbox[1].id);
  team.close();
  team = open();
  assert.deepEqual(team.inbox(), inbox);
  for (const i of [1, 0]) {
    await team.reply(inbox[i].id, trace.answers[i]);
    await team.reply(inbox[i].id, trace.answers[i]);
    observed.replyOrder.push(await team.handle(ids[i]).result());
  }
  try {
    await team.reply(inbox[1].id, "changed");
  } catch (error) {
    observed.changed = error.code;
  }
  observed.finished = ids.map(key => team.inspect(key).status);
  observed.replayed = (await team.delegate({ to: "ask", ...trace.jobs[0] })).id === ids[0];
  const lead = await team.delegate({ to: "lead", input: "turn" });
  observed.joined = await lead.result();
  const stop = await team.delegate({ to: "park", input: "halt" });
  for (let i = 0; i < 100 && !team.inbox().length; i++) await nextTurn();
  assert.equal(team.inbox()[0].taskId, stop.id);
  await stop.cancel();
  assert.deepEqual(team.inbox(), []);
  observed.cancelled = team.inspect(stop.id).status;
  const failed = await team.delegate({ to: "fail", input: "first" });
  const dependent = await team.delegate({ to: "work", input: "blocked", after: [failed.id] });
  const group = await team.delegate({ to: "split", input: "change" });
  await assert.rejects(failed.result(), { code: "failed", taskId: failed.id });
  await assert.rejects(dependent.result(), { code: "dependency_failed", taskId: dependent.id });
  const failure = {};
  try {
    await group.result();
  } catch (error) {
    failure.result = error.code;
  }
  for (let i = 0; i < 100 && !team.inbox().length; i++) await nextTurn();
  const [sibling] = team.inbox();
  assert.equal(sibling.rootTaskId, group.id);
  failure.root = team.inspect(failed.id).status;
  failure.dependent = team.inspect(dependent.id).status;
  failure.join = team.inspect(group.id).status;
  failure.stopped = await group.cancel();
  failure.sibling = team.inspect(sibling.taskId).status;
  failure.questions = team.inbox().length;
  observed.failure = failure;
  assert.deepEqual(observed, trace.expected);
  for (const event of trace.invalid) assert.throws(() => decodeEvent(event), TypeError);
  console.log(canonical({ observed, events: trace.events.map(decodeEvent) }));
} finally {
  team.close();
  rmSync(root, { recursive: true, force: true });
}
