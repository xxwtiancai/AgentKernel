import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { decidePart } from "agentkernel-scheduler/v2";
import { openStore } from "agentkernel-scheduler/sqlite";

const scope = "trajectories";
const host = "@host";
const note = (id, from, to, body) => ({ kind: "post", mail: { kind: "note", id, from, to, body } });
const wait = (turn, item) => ({ kind: "park", attempt: turn.attempt, grant: turn.grant,
  open: [item], waitFor: [{ kind: item.kind, id: item.id }] });
const child = id => ({ kind: "task", id, to: id, input: id, after: [] });
const result = (turn, body, outcome = "succeeded") => ({
  kind: "report", attempt: turn.attempt, grant: turn.grant, outcome, result: body,
});

function fixture(t, capacity = 2) {
  const dir = mkdtempSync(join(tmpdir(), "ak-trajectories-"));
  const file = join(dir, "host.sqlite");
  const log = join(dir, "receiver.jsonl");
  const targets = Object.fromEntries(["lead", "A", "B", "C", "worker", "X", "Y"].map(id =>
    [id, { instance: id, state: "idle", caps: { routes: ["queue"], cancel: true, lookup: true, dedup: false } }]));
  let store = openStore(file, scope);
  let nowMs = 100;
  let seq = 0;
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const facts = principal => ({
    mode: "L2", principal, instance: principal, generation: 1, namespace: "test", policy: "v1",
    authorized: true, targets, capacity, nowMs,
  });
  const send = (actor, fact, id = String(++seq)) =>
    store.apply({ schema: 2, scope, actor, id, fact }, facts(actor));
  const graph = () => store.read().graph;
  function submit(task, to, after = [], owner = "lead") {
    const submitted = send(owner, { kind: "submit", task, lane: task, to, after, input: task });
    assert.equal(submitted.outcome, "applied");
    assert.deepEqual(submitted.actions, []);
  }
  function execute(action, evidence = "accepted") {
    const claimed = store.claim(action.id, facts(host));
    assert.equal(claimed?.state, "inflight");
    const { intent } = claimed;
    const ids = intent.kind === "deliver" ? [intent.message] : intent.messageIds ?? [];
    const mail = graph().mail;
    const received = ids.map(id => {
      const item = mail.find(m => m.id === id);
      assert.equal(item.to, intent.target);
      return [item.id, item.body];
    });
    appendFileSync(log, JSON.stringify({ ...intent, received, evidence }) + "\n", { flush: true });
    return intent;
  }
  function accept(action, binding = {}) {
    const intent = execute(action);
    const receipt = send(host, { kind: "receipt", action: action.id, evidence: "accepted", ...binding });
    assert.equal(receipt.outcome, "applied");
    assert.deepEqual(receipt.actions, []);
    return intent;
  }
  function next(kind, task, binding) {
    const { actions } = send(host, { kind: "tick" });
    assert.deepEqual(actions.map(a => [a.intent.kind, a.intent.task]), [[kind, task]]);
    return accept(actions[0], binding);
  }
  return { targets, send, submit, graph, next, execute, accept,
    setTime(value) { nowMs = value; },
    tick: () => send(host, { kind: "tick" }),
    release: turn => assert.equal(send(host, { kind: "release", grant: turn.grant }).outcome, "applied"),
    reopen() { store.close(); store = openStore(file, scope); },
    history: () => store.history(facts(host)),
    received: () => readFileSync(log, "utf8").trimEnd().split("\n").map(line => JSON.parse(line)),
  };
}

test("R02 code progress and test success cannot release review before code success", t => {
  const h = fixture(t);
  h.submit("code", "X");
  h.submit("tests", "Y");
  h.submit("review", "worker");
  const revision = h.graph().revision;
  const edges = h.send("lead", { kind: "dependencies", task: "review", epoch: 0, revision,
    version: "1", add: ["code", "tests"], remove: [] });
  assert.equal(edges.outcome, "applied");
  const starts = h.tick().actions;
  assert.deepEqual(starts.map(a => a.intent.task), ["code", "tests"]);
  const [code, tests] = starts.map(action => h.accept(action));
  const progress = h.send("X", note("progress", "X", "lead", "90%"));
  assert.deepEqual(progress.actions.map(a => a.intent.message), ["progress"]);
  h.accept(progress.actions[0]);
  assert.equal(h.graph().tasks.find(t => t.id === "review").status, "blocked");
  const tested = h.send("Y", result(tests, "passed"));
  h.release(tests);
  h.accept(tested.actions[0]);
  assert.deepEqual(h.tick().actions, []);
  assert.equal(h.graph().tasks.find(t => t.id === "review").status, "blocked");
  const coded = h.send("X", result(code, "done"));
  h.release(code);
  h.accept(coded.actions[0]);
  h.reopen();
  h.next("start", "review");
  assert.deepEqual(h.tick().actions, []);
  assert.deepEqual(h.received().map(a => a.task ?? a.received[0][1]),
    ["code", "tests", "90%", "passed", "done", "review"]);
});

for (const end of ["failed", "cancelled"]) {
  test("R02 a " + end + " prerequisite leaves review blocked with its cause", t => {
    const h = fixture(t);
    h.submit("code", "X");
    h.submit("tests", "Y");
    h.submit("review", "worker", ["code", "tests"]);
    if (end === "cancelled") h.send("lead", { kind: "stop", task: "tests", epoch: 0 });
    const actions = h.tick().actions;
    const code = h.accept(actions[0]);
    if (end === "failed") {
      const tests = h.accept(actions[1]);
      h.send("Y", result(tests, "assertion failed", "failed"));
      h.release(tests);
    }
    h.send("X", result(code, "done"));
    h.release(code);
    const check = h.tick();
    assert.deepEqual(check.actions, []);
    assert.ok(check.reasons.some(r => r.subject === "review" && r.code === "dependency_failed"));
    assert.deepEqual(h.graph().tasks.map(t => t.status), ["succeeded", end, "blocked"]);
    assert.deepEqual(h.received().map(a => a.task), end === "failed" ? ["code", "tests"] : ["code"]);
  });
}

function questions(t) {
  const h = fixture(t);
  h.submit("X", "X");
  h.submit("Y", "Y");
  const initial = h.tick().actions;
  assert.deepEqual(initial.map(a => a.intent.task), ["X", "Y"]);
  const turns = initial.map(action => h.accept(action));
  for (const [index, turn] of turns.entries()) {
    const ask = { kind: "question", id: "Q" + (index + 1), to: "worker", body: "Proceed?" };
    const posted = h.send(turn.target, wait(turn, ask));
    assert.deepEqual(posted.actions.map(a => a.intent.message), [ask.id]);
    h.accept(posted.actions[0]);
  }
  h.targets.worker.state = "busy";
  h.targets.worker.caps.routes = ["steer", "queue"];
  const reply = index => ({ kind: "answer", id: "R" + index, replyTo: "Q" + index, body: "answer-" + index,
    from: "worker", to: turns[index - 1].target, task: turns[index - 1].task, attempt: turns[index - 1].attempt });
  return { h, reply };
}

test("R04 a busy recipient answers two identical prompts in reverse with a human interjection", t => {
  const { h, reply } = questions(t);
  assert.throws(() => h.send("worker", { kind: "post", mail: { ...reply(2), replyTo: "Q1" } }));
  assert.deepEqual(h.graph().tasks.map(t => t.status), ["waiting", "waiting"]);
  h.send("worker", { kind: "post", mail: reply(2) });
  assert.deepEqual(h.graph().tasks.map(t => t.status), ["waiting", "ready"]);
  const human = h.send("lead", note("human", "lead", "worker", "Proceed?"));
  assert.deepEqual(human.actions.map(a => a.intent.route), ["steer"]);
  h.accept(human.actions[0]);
  h.reopen();
  assert.deepEqual(h.graph().tasks.map(t => t.status), ["waiting", "ready"]);
  h.send("worker", { kind: "post", mail: reply(1) });
  const resumes = h.tick().actions;
  assert.deepEqual(resumes.map(a => a.intent.kind), ["resume", "resume"]);
  for (const action of resumes) h.accept(action);
  const arrivals = h.received().filter(a => a.kind === "resume");
  assert.deepEqual(arrivals.map(a => [a.target, a.received]).sort(),
    [["X", [["R1", "answer-1"]]], ["Y", [["R2", "answer-2"]]]]);
  assert.deepEqual(h.tick().actions, []);
});

test("R04 a delivery preview with no question key is unknown, never the latest chat", t => {
  const { h, reply } = questions(t);
  const before = h.graph();
  const message = { ...reply(2), delivery: "pending" };
  const preview = message => decidePart({ kind: "delivery", target: h.targets.Y, message });
  assert.deepEqual(preview(message), { kind: "deliver", target: "Y", route: "queue", message: "R2" });
  const { replyTo, ...unbound } = message;
  assert.equal(replyTo, "Q2");
  assert.deepEqual(preview(unbound), { kind: "unknown" });
  assert.deepEqual(h.graph(), before);
});

test("R05 refusing a steer keeps both messages queued and the original turn running", t => {
  const h = fixture(t, 1);
  h.submit("turn1", "worker");
  const active = h.next("start", "turn1");
  h.targets.worker.state = "busy";
  const [first] = h.send("lead", note("M1", "lead", "worker", "human request")).actions;
  assert.equal(first.intent.route, "queue");
  h.targets.worker.caps.routes = ["steer", "queue"];
  const [steer] = h.send("lead", note("M2", "lead", "worker", "follow-up")).actions;
  assert.equal(steer.intent.route, "steer");
  h.execute(steer, "rejected");
  const rejected = h.send(host, { kind: "receipt", action: steer.id, evidence: "rejected" });
  assert.deepEqual(rejected.actions.map(a => [a.intent.kind, a.intent.message, a.intent.route]),
    [["deliver", "M2", "queue"]]);
  h.reopen();
  const pending = h.graph();
  assert.deepEqual(pending.mail.map(m => [m.id, m.delivery]), [["M1", "pending"], ["M2", "pending"]]);
  assert.deepEqual(pending.pending.map(a => a.id), [first.id, rejected.actions[0].id]);
  for (const action of pending.pending) h.accept(action);
  assert.deepEqual(h.received().map(a => [a.kind, a.route, a.message]), [
    ["start", undefined, undefined], ["deliver", "steer", "M2"],
    ["deliver", "queue", "M1"], ["deliver", "queue", "M2"],
  ]);
  assert.deepEqual(h.received().filter(a => a.kind === "deliver" && a.evidence === "accepted")
    .map(a => a.received), [[["M1", "human request"]], [["M2", "follow-up"]]]);
  assert.deepEqual(h.graph().attempts.map(a => [a.id, a.grant, a.phase, a.stopRequested]),
    [[active.attempt, active.grant, "running", false]]);
  assert.equal(h.graph().tasks[0].status, "active");
  assert.deepEqual(h.tick().actions, []);
});

function retryOnSameRun(t) {
  const h = fixture(t, 1);
  h.submit("T", "worker");
  const binding = { session: "original", run: "same-run" };
  const old = h.next("start", "T", binding);
  h.send("worker", result(old, "workspace_setup_failed", "failed"));
  h.release(old);
  assert.equal(h.send("lead", { kind: "retry", task: "T", epoch: 0 }).outcome, "applied");
  const current = h.next("start", "T", binding);
  assert.notEqual(current.attempt, old.attempt);
  assert.notEqual(current.grant, old.grant);
  assert.deepEqual(h.graph().attempts.map(a => [a.session, a.run]),
    [["original", "same-run"], ["original", "same-run"]]);
  const stale = result(old, "late_workspace_failure", "failed");
  const before = h.graph();
  const late = h.send("worker", stale, "late");
  assert.equal(late.outcome, "stale");
  assert.deepEqual(late.actions, []);
  assert.deepEqual(h.graph(), before);
  return { h, current, stale };
}

test("R06 a shared run identifier cannot replace the live attempt, including after replay", t => {
  const { h, current } = retryOnSameRun(t);
  const success = result(current, "R");
  const decision = h.send("worker", success, "complete");
  assert.equal(decision.outcome, "applied");
  assert.deepEqual(decision.actions.map(a => [a.intent.kind, a.intent.target]), [["deliver", "lead"]]);
  h.release(current);
  h.reopen();
  const replay = h.send("worker", success, "complete");
  assert.equal(replay.outcome, "duplicate");
  assert.deepEqual(replay.actions, []);
  assert.deepEqual(h.graph().pending.map(a => a.id), [decision.actions[0].id]);
  h.accept(decision.actions[0]);
  assert.deepEqual(h.tick().actions, []);
  assert.deepEqual(h.received().map(a => [a.kind, a.target, a.received.map(([, body]) => body)]),
    [["start", "worker", []], ["start", "worker", []], ["deliver", "lead", ["R"]]]);
  assert.deepEqual(h.graph().tasks.map(t => [t.status, t.current, t.result]),
    [["succeeded", current.attempt, "R"]]);
});

test("R06 the verified late failure of a superseded attempt remains separately auditable once", t => {
  const { h, stale } = retryOnSameRun(t);
  h.reopen();
  assert.equal(h.send("worker", stale, "late").outcome, "stale");
  assert.deepEqual(h.history().map(record => record.event.fact), [stale]);
  assert.deepEqual(h.graph().tasks.map(t => t.status), ["active"]);
});

test("R09 an idle child cannot complete before its required descendant and reports exactly once", t => {
  const h = fixture(t, 1);
  h.submit("B", "B", [], "A");
  const b = h.next("start", "B");
  h.targets.B.state = "busy";
  h.send("B", wait(b, child("C")));
  const c = h.next("start", "C");
  h.targets.C.state = "busy";
  h.targets.B.state = "idle";
  const idle = h.tick();
  assert.deepEqual(idle.actions, []);
  assert.deepEqual(h.graph().tasks.map(t => [t.id, t.status]), [["B", "waiting"], ["C", "active"]]);
  assert.deepEqual(h.graph().mail, []);
  const premature = h.graph();
  assert.throws(() => h.send("B", result(b, "premature")));
  assert.deepEqual(h.graph(), premature);
  assert.deepEqual(h.send("C", result(c, "child-result")).actions, []);
  h.release(c);
  h.reopen();
  const resume = h.next("resume", "B");
  assert.equal(resume.attempt, b.attempt);
  assert.notEqual(resume.grant, b.grant);
  assert.deepEqual(h.received().at(-1).received.map(([, body]) => body), ["child-result"]);
  const done = h.send("B", result(resume, "B-result"));
  assert.equal(done.actions.length, 1);
  h.accept(done.actions[0]);
  h.release(resume);
  assert.deepEqual(h.tick().actions, []);
  assert.deepEqual(h.received().map(a => [a.kind, a.target]),
    [["start", "B"], ["start", "C"], ["resume", "B"], ["deliver", "A"]]);
  assert.deepEqual(h.received().at(-1).received.map(([, body]) => body), ["B-result"]);
});

test("R09 the required grandchild failure remains identifiable at both parked ancestors", t => {
  const h = fixture(t, 1);
  h.submit("A", "A");
  const a = h.next("start", "A");
  h.send("A", wait(a, child("B")));
  const b = h.next("start", "B");
  h.send("B", wait(b, child("C")));
  const c = h.next("start", "C");
  const failed = h.send("C", result(c, "workspace unavailable", "failed"));
  assert.deepEqual(failed.actions, []);
  h.release(c);
  h.reopen();
  const check = h.tick();
  assert.deepEqual(check.actions, []);
  assert.deepEqual(check.reasons.filter(r => r.code === "dependency_failed").map(r => r.subject).sort(), ["A", "B"]);
  assert.deepEqual(h.graph().tasks.map(t => [t.id, t.status, t.result]),
    [["A", "blocked", undefined], ["B", "blocked", undefined], ["C", "failed", "workspace unavailable"]]);
  assert.deepEqual(h.received().map(a => [a.kind, a.target]), [["start", "A"], ["start", "B"], ["start", "C"]]);
});

test("R07 a previous cancellation cannot wake a parked parent while its child awaits retry", t => {
  const h = fixture(t, 1);
  h.setTime(10);
  h.submit("parent", "B", [], "A");
  const parent = h.next("start", "parent");
  h.send("B", wait(parent, child("C")));
  const first = h.next("start", "C");
  h.send("C", result(first, "quota", "failed"));
  h.release(first);
  h.submit("previous", "C", [], "B");
  const cancelled = h.next("start", "previous");
  const [cancel] = h.send("B", { kind: "stop", task: "previous", epoch: 0 }).actions;
  assert.equal(h.execute(cancel).kind, "cancel");
  const stopped = { kind: "stopped", attempt: cancelled.attempt, grant: cancelled.grant };
  assert.equal(h.send(host, stopped, "old-exit").outcome, "applied");
  assert.equal(h.send("B", { kind: "retry", task: "C", epoch: 0, notBeforeMs: 100 }).outcome, "applied");
  for (const time of [60, 70]) {
    h.setTime(time);
    h.reopen();
    assert.equal(h.send(host, stopped, "old-exit").outcome, "duplicate");
    assert.deepEqual(h.tick().actions, []);
    assert.equal(h.graph().tasks.find(task => task.id === "parent").status, "waiting");
    assert.equal(h.graph().tasks.find(task => task.id === "previous").status, "cancelled");
    assert.equal(h.graph().attempts.filter(a => a.task === "C").length, 1);
    assert.equal(h.received().filter(a => a.kind === "resume").length, 0);
  }
  h.setTime(100);
  const second = h.next("start", "C");
  assert.notEqual(second.attempt, first.attempt);
  assert.deepEqual(h.tick().actions, []);
  assert.equal(h.graph().attempts.filter(a => a.task === "C").length, 2);
  assert.equal(h.send("C", result(second, "done")).outcome, "applied");
  h.release(second);
  const resumed = h.next("resume", "parent");
  assert.equal(resumed.attempt, parent.attempt);
  assert.deepEqual(h.received().at(-1).received.map(([, body]) => body), ["done"]);
  assert.equal(h.received().filter(a => a.kind === "resume").length, 1);
  assert.deepEqual(h.tick().actions, []);
});
