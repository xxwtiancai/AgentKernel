import assert from "node:assert/strict";
import test from "node:test";
import { checkAccess, createDomain, createRoster, decide, updateRoster } from "agentkernel-scheduler/v2";

const scope = "one";
const caps = { routes: ["queue"], lookup: true, dedup: true, cancel: true };
const submit = task => ({ kind: "submit", task, lane: task, to: "worker", input: task, after: [] });
const tick = { kind: "tick" };

function admin(r, op) {
  return updateRoster(r, op, { admin: true, scope: r.scope, revision: r.revision, nowMs: 10 });
}

function join(r, id, generation, action) {
  return admin(r, { kind: "join", member: {
    id, generation, role: id, visibility: "managed", instance: id + "-" + generation,
    permissions: [{ action, target: "worker", generation: id === "worker" ? generation : 1 }],
  } });
}

function roster(tenant = scope, permission = "answer") {
  const workers = join(createRoster(tenant), "worker", 1, "report");
  return join(join(workers, "owner", 1, "delegate"), "peer", 1, permission);
}

function replace(r, id, action) {
  return join(admin(r, { kind: "leave", id }), id, 2, action);
}

function send(state, r, actor, fact, id = String(state.graph.revision)) {
  const current = r.members.filter(m => m.leftAtRevision === undefined);
  const caller = current.find(m => m.id === actor);
  const targets = Object.fromEntries(current.map(m => [m.id, { state: "idle", instance: m.instance, caps }]));
  return decide(state, { scope, schema: 2, actor, id, fact }, {
    mode: "L2", namespace: "desk", principal: actor, instance: caller?.instance ?? "@host",
    memberGeneration: caller?.generation, roster: r, authorized: true,
    generation: 1, policy: "default", nowMs: 10, capacity: 1, targets,
  });
}

function running(r) {
  const queue = send(createDomain(scope), r, "owner", submit("work"));
  const start = send(queue.next, r, "@host", tick);
  const [action] = start.actions;
  assert.equal(action.intent.kind, "start");
  const accepted = send(start.next, r, "@host", { kind: "receipt", action: action.id, evidence: "accepted" });
  return { state: accepted.next, attempt: action.intent.attempt, grant: action.intent.grant };
}

test("F02 a host tick cannot use another tenant's otherwise identical roster", () => {
  const r = roster();
  const queued = send(createDomain(scope), r, "owner", submit("work")).next;
  assert.throws(() => send(queued, roster("two"), "@host", tick));
  assert.deepEqual(send(queued, r, "@host", tick).actions.map(a => a.intent.task), ["work"]);
});

test("K01 a new holder of an owner ID cannot silently inherit queued work", () => {
  const r = roster();
  const queued = send(createDomain(scope), r, "owner", submit("old")).next;
  const current = replace(r, "owner", "delegate");
  const fresh = send(queued, current, "owner", submit("new")).next;
  const picked = send(fresh, current, "@host", tick);
  assert.deepEqual(picked.actions.map(a => a.intent.task), ["new"]);
});

test("M02.5 a new worker instance cannot ask a question for an earlier instance's attempt", () => {
  const r = roster();
  const { state, attempt } = running(r);
  const question = { kind: "post", mail: { kind: "question", id: "Q", from: "worker",
    to: "peer", task: "work", attempt, body: "Continue?" } };
  assert.equal(send(state, r, "worker", question).actions[0].intent.message, "Q");
  const late = send(state, replace(r, "worker", "report"), "worker", question);
  assert.equal(late.outcome, "stale");
  assert.deepEqual(late.actions, []);
  assert.deepEqual(late.next, state);
});

test("F11 a named addressee still needs permission to answer the questioner", () => {
  for (const permission of ["answer", "observe"]) {
    const r = roster(scope, permission);
    const { state, attempt } = running(r);
    const task = "work";
    const question = { kind: "question", id: "Q", from: "worker", to: "peer", task, attempt, body: "Continue?" };
    const pending = send(state, r, "worker", { kind: "post", mail: question }).next;
    const answer = { kind: "answer", id: "R", replyTo: "Q", from: "peer", to: "worker", task, attempt, body: "yes" };
    const reply = () => send(pending, r, "peer", { kind: "post", mail: answer });
    assert.equal(checkAccess(r, { scope, actor: "peer", instance: "peer-1", generation: 1,
      action: "answer", target: "worker" }), permission === "answer");
    if (permission === "answer") assert.equal(reply().outcome, "applied");
    else assert.throws(reply);
  }
});

test("F02 a replacement worker cannot recover an old report receipt by reusing the command ID", () => {
  const r = roster();
  const { state, attempt, grant } = running(r);
  const report = { kind: "report", attempt, grant, result: "patch", outcome: "succeeded" };
  const first = send(state, r, "worker", report, "report-1");
  assert.equal(first.outcome, "applied");
  const replay = send(first.next, r, "worker", report, "report-1");
  assert.equal(replay.outcome, "duplicate");
  assert.equal(replay.decisionId, first.decisionId);
  const stranger = send(first.next, replace(r, "worker", "report"), "worker", report, "report-1");
  assert.equal(stranger.outcome, "stale");
  assert.notEqual(stranger.decisionId, first.decisionId);
  assert.deepEqual(stranger.next, first.next);
});

test("F02 replacing the owner during execution cannot redirect the old result", () => {
  const r = roster();
  const { state, attempt, grant } = running(r);
  const report = { kind: "report", attempt, grant, result: "private", outcome: "succeeded" };
  const current = replace(r, "owner", "delegate");
  const done = send(state, current, "worker", report);
  assert.equal(done.next.graph.tasks[0].result, "private");
  assert.deepEqual(done.actions, []);
  assert.deepEqual(send(done.next, current, "@host", tick).actions, []);
  const moved = send(state, r, "owner", { kind: "handoff", task: "work", epoch: 0, to: "peer" });
  const forwarded = send(moved.next, r, "worker", report);
  assert.deepEqual(forwarded.actions.map(a => a.intent.target), ["peer"]);
});
