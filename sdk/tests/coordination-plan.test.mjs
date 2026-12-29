import test from "node:test";
import assert from "node:assert/strict";
import { plan } from "agentkernel-scheduler/coordination";

const empty = () => ({
  schema: 1, scope: "project", revision: 0, tasks: [], attempts: [], mail: [], pending: [],
});
const target = (state, routes = ["queue"]) => ({
  state, caps: { routes, lookup: true, dedup: false, cancel: true },
});
const context = () => ({
  nowMs: 100, capacity: 1, admission: "kernel", eligible: [],
  targets: {
    lead: target("busy"), next: target("busy"), reviewer: target("busy"),
    w1: target("idle"), w2: target("idle"), w3: target("idle"), w4: target("idle"),
  },
});
const event = (id, actor, fact) => ({ schema: 1, scope: "project", id, actor, fact });
const submit = (task, to = "w1", lane = "A", after = []) =>
  ({ kind: "submit", task, lane, to, input: "input/" + task, after });
const starts = decision => decision.actions.filter(a => ["start", "resume"].includes(a.intent.kind));
const report = (attempt, result, outcome = "succeeded") => ({ kind: "report", attempt, result, outcome });
const child = (id, to, after = []) => ({ kind: "task", id, to, after, input: "input/" + id });
const park = ({ attempt, grant }, ...open) => ({
  kind: "park", attempt, grant, open, waitFor: open.map(({ kind, id }) => ({ kind, id })),
});
const results = (state, task) => state.mail.filter(m => m.kind === "result" && m.task === task);

// Keep the host's candidate set explicit. A decision cannot reuse the last call's eligibility.
function host(options = {}, initial = empty()) {
  const ctx = { ...context(), ...options };
  let snapshot = initial;
  let seq = initial.revision;
  const apply = (actor, fact, eligible = []) => {
    const decision = plan(snapshot, event("event-" + ++seq, actor, fact), { ...ctx, eligible });
    assert.equal(decision.expectedRevision, snapshot.revision);
    assert.ok(starts(decision).length <= 1);
    snapshot = decision.next;
    return decision;
  };
  return {
    ctx, apply,
    get state() { return snapshot; },
    task: id => snapshot.tasks.find(t => t.id === id),
    attempt: id => snapshot.attempts.find(a => a.id === id),
    restart: () => host(ctx, JSON.parse(JSON.stringify(snapshot))),
    tick: (...eligible) => apply("@host", { kind: "tick" }, eligible),
    receipt: (action, evidence, info) =>
      apply("@host", { kind: "receipt", action: action.id, evidence, ...info }),
    release: grant => apply("@host", { kind: "release", grant }),
  };
}

function running(h, id, info) {
  const [action] = starts(h.tick(id));
  assert.equal(action.intent.task, id);
  h.receipt(action, "accepted", info);
  return action.intent;
}

test("a replay on the same inputs produces the same reservation without mutating host state", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const args = [h.state, event("tick-1", "@host", { kind: "tick" }), { ...h.ctx, eligible: ["a"] }];
  const before = structuredClone(args);
  const decision = plan(...args);
  assert.deepEqual(args, before);
  assert.deepEqual(plan(...structuredClone(before)), decision);
  const [start] = starts(decision);
  assert.equal(start.intent.task, "a");
  assert.equal(decision.next.tasks[0].current, start.intent.attempt);
  assert.equal(decision.next.attempts[0].grant, start.intent.grant);
  assert.ok(decision.next.pending.some(a => a.id === start.id));
});

test("two slots serve two lanes before a second sibling, regardless of candidate order", () => {
  const h = host({ capacity: 2 });
  for (const [id, worker, lane] of [["a", "w1", "A"], ["b", "w2", "A"], ["c", "w3", "A"], ["d", "w4", "B"]]) {
    h.apply("lead", submit(id, worker, lane));
  }
  const [first] = starts(h.tick("d", "c", "b", "a"));
  const [second] = starts(h.tick("b", "c", "d"));
  assert.equal(first.intent.task, "a");
  assert.equal(second.intent.task, "d");
  assert.notEqual(first.intent.grant, second.intent.grant);
  assert.deepEqual(starts(h.tick("b", "c")), []);
});

test("arriving lanes cannot indefinitely pass a sibling already in the rotation", () => {
  const h = host();
  h.apply("lead", submit("a1", "w1", "A"));
  h.apply("lead", submit("a2", "w1", "A"));
  h.apply("lead", submit("b", "w2", "B"));
  const finish = (actor, start) => {
    h.receipt(start, "accepted");
    h.apply(actor, report(start.intent.attempt, "done"));
    h.release(start.intent.grant);
  };
  finish("w1", starts(h.tick("a1", "a2", "b"))[0]);
  const [b] = starts(h.tick("a2", "b"));
  assert.equal(b.intent.task, "b");
  h.apply("lead", submit("c", "w3", "C"));
  finish("w2", b);
  assert.equal(starts(h.restart().tick("a2", "c"))[0].intent.task, "a2");
});

test("host admission waits for the host's grant and never launches a second queue on tick", () => {
  const h = host({ admission: "host", capacity: 2 });
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2"));
  assert.deepEqual(starts(h.tick("a", "b")), []);
  const [start] = starts(h.apply("@host", { kind: "admit", task: "b", grant: "host-slot" }, ["a", "b"]));
  assert.equal(start.intent.task, "b");
  assert.equal(start.intent.grant, "host-slot");
  h.receipt(start, "accepted");
  assert.equal(h.attempt(start.intent.attempt).phase, "running");
  assert.deepEqual(starts(h.tick("a")), []);
  assert.equal(h.task("a").status, "ready");
});

test("a successful report unlocks a dependency but only release frees capacity", () => {
  const h = host();
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2", "A", ["a"]));
  const [start] = starts(h.tick("b", "a"));
  h.receipt(start, "accepted");
  assert.equal(h.task("b").status, "blocked");
  h.apply("w1", report(start.intent.attempt, "result/a"));
  assert.equal(h.task("b").status, "ready");
  assert.deepEqual(starts(h.tick("b")), []);
  h.release(start.intent.grant);
  assert.equal(starts(h.tick("b"))[0].intent.task, "b");
});

test("a failure keeps review blocked even after the other prerequisite succeeds", () => {
  const h = host();
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2"));
  h.apply("lead", submit("review", "w3", "B", ["a", "b"]));
  const a = running(h, "a");
  h.apply("w1", report(a.attempt, "done"));
  h.release(a.grant);
  assert.deepEqual(starts(h.tick("review")), []);
  const b = running(h, "b");
  h.apply("w2", report(b.attempt, "error", "failed"));
  h.release(b.grant);
  assert.equal(h.task("review").status, "blocked");
  assert.deepEqual(starts(h.tick("review")), []);
});

test("a single slot can descend two levels and returns to the original attempts", () => {
  const h = host();
  h.apply("lead", submit("parent"));
  const parent = running(h, "parent");
  h.apply("w1", park(parent, child("child", "w2")));
  assert.equal(h.task("child").lane, h.task("parent").lane);
  assert.equal(h.attempt(parent.attempt).grant, undefined);
  const branch = running(h, "child");
  h.apply("w2", park(branch, child("leaf", "w3")));
  const leaf = running(h, "leaf");
  assert.equal(h.task("parent").status, "waiting");
  assert.equal(h.task("child").status, "waiting");
  h.apply("w3", report(leaf.attempt, "leaf-done"));
  h.release(leaf.grant);
  const resumed = running(h, "child");
  assert.equal(resumed.kind, "resume");
  assert.equal(resumed.attempt, branch.attempt);
  assert.notEqual(resumed.grant, branch.grant);
  h.release(branch.grant);
  assert.equal(h.attempt(branch.attempt).grant, resumed.grant);
  h.apply("w2", { ...report(branch.attempt, "child-done"), grant: resumed.grant });
  h.release(resumed.grant);
  const last = running(h, "parent");
  assert.equal(last.kind, "resume");
  assert.equal(last.attempt, parent.attempt);
  assert.notEqual(last.grant, parent.grant);
});

test("a park that creates a dependency cycle leaves the entire batch uncommitted", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const a = running(h, "a");
  const before = structuredClone(h.state);
  assert.throws(() => h.apply("w1", park(a, child("ok", "w2"), child("cycle", "w3", ["a"]))));
  assert.deepEqual(h.state, before);
});

test("a late failure from an old attempt cannot overwrite a retry on the same provider run", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const old = running(h, "a", { run: "shared" });
  h.apply("w1", report(old.attempt, "first-failure", "failed"));
  h.release(old.grant);
  h.apply("lead", { kind: "retry", task: "a", epoch: h.task("a").epoch });
  const retry = running(h, "a", { run: "shared" });
  assert.notEqual(retry.attempt, old.attempt);
  const stale = h.apply("w1", report(old.attempt, "late-failure", "failed"));
  assert.ok(stale.reasons.some(r => r.code === "stale"));
  assert.equal(h.task("a").status, "active");
  h.apply("w1", report(retry.attempt, "success"));
  assert.equal(h.task("a").result, "success");
  assert.equal(results(h.state, "a").filter(m => m.attempt === retry.attempt).length, 1);
});

test("two cold starts cannot run an ineligible retry before the host opens it", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const [first] = starts(h.tick("a"));
  h.receipt(first, "rejected");
  assert.equal(h.task("a").status, "failed");
  h.apply("lead", { kind: "retry", task: "a", epoch: h.task("a").epoch });
  const one = h.restart();
  assert.deepEqual(starts(one.tick()), []);
  const two = one.restart();
  assert.deepEqual(starts(two.tick()), []);
  const retry = running(two, "a");
  assert.notEqual(retry.attempt, first.intent.attempt);
});

test("handoff replaces an unclaimed start without consuming another grant", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const [old] = starts(h.tick("a"));
  const epoch = h.task("a").epoch;
  const change = h.apply("lead", { kind: "handoff", task: "a", epoch, to: "next" }, ["a"]);
  const [replacement] = starts(change);
  assert.notEqual(replacement.id, old.id);
  assert.equal(replacement.intent.attempt, old.intent.attempt);
  assert.equal(replacement.intent.grant, old.intent.grant);
  assert.equal(replacement.guard.epoch, epoch + 1);
  assert.ok(!h.state.pending.some(a => a.id === old.id));
  assert.deepEqual(starts(h.tick("a")), []);
});

test("handoff after a host claim does not relaunch an unresolved attempt", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const [start] = starts(h.tick("a"));
  const claimed = structuredClone(h.state);
  claimed.revision++;
  claimed.pending.find(a => a.id === start.id).state = "inflight";
  const recovered = host(h.ctx, claimed);
  const handoff = recovered.apply("lead", {
    kind: "handoff", task: "a", epoch: h.task("a").epoch, to: "next",
  }, ["a"]);
  assert.deepEqual(starts(handoff), []);
  assert.deepEqual(starts(recovered.tick("a")), []);
  assert.equal(recovered.attempt(start.intent.attempt).grant, start.intent.grant);
  assert.equal(recovered.task("a").current, start.intent.attempt);
  assert.ok(recovered.state.pending.some(a => a.id === start.id));
});

test("old control is stale after handoff but the original worker can report to the new owner", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const a = running(h, "a");
  const epoch = h.task("a").epoch;
  h.apply("lead", { kind: "handoff", task: "a", epoch, to: "next" });
  const control = h.apply("lead", { kind: "stop", task: "a", epoch });
  assert.ok(control.reasons.some(r => r.code === "stale"));
  assert.equal(h.task("a").status, "active");
  h.apply("w1", report(a.attempt, "done"));
  assert.deepEqual(results(h.state, "a").map(m => m.to), ["next"]);
});

test("an unknown start is inspected under its original action id, never relaunched", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const [start] = starts(h.tick("a"));
  const uncertain = h.receipt(start, "unknown");
  assert.ok(uncertain.actions.some(a => a.intent.kind === "inspect" && a.intent.original === start.id));
  assert.equal(h.task("a").status, "uncertain");
  const recovered = h.restart();
  assert.deepEqual(starts(recovered.tick("a")), []);
  recovered.receipt(start, "accepted", { session: "provider", run: "original" });
  assert.equal(recovered.attempt(start.intent.attempt).run, "original");
  assert.equal(recovered.attempt(start.intent.attempt).phase, "running");
  assert.equal(recovered.state.attempts.length, 1);
});

test("unknown delivery without lookup or dedup survives a restart without guessing", () => {
  const h = host();
  h.ctx.targets.w1.caps.lookup = false;
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2"));
  const [start] = starts(h.tick("a"));
  assert.deepEqual(h.receipt(start, "unknown").actions, []);
  const recovered = h.restart();
  recovered.ctx.nowMs += 86_400_000;
  assert.deepEqual(recovered.tick("a", "b").actions, []);
  assert.equal(recovered.attempt(start.intent.attempt).grant, start.intent.grant);
  assert.equal(recovered.state.pending.find(a => a.id === start.id).state, "unknown");
});

test("a stop with lost confirmation blocks downstream work despite a late success", () => {
  const h = host();
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2", "A", ["a"]));
  const a = running(h, "a");
  const stop = h.apply("lead", { kind: "stop", task: "a", epoch: h.task("a").epoch });
  const cancel = stop.actions.find(action => action.intent.kind === "cancel");
  assert.equal(cancel.intent.attempt, a.attempt);
  h.receipt(cancel, "unknown");
  h.apply("w1", report(a.attempt, "late-result"));
  assert.equal(h.task("a").status, "uncertain");
  assert.equal(h.attempt(a.attempt).grant, a.grant);
  assert.deepEqual(results(h.state, "a"), []);
  assert.equal(h.task("b").status, "blocked");
  h.receipt(cancel, "stopped");
  assert.equal(h.task("a").status, "cancelled");
  assert.equal(h.attempt(a.attempt).grant, undefined);
  assert.deepEqual(starts(h.tick("b")), []);
});

test("an answer to the second of two identical questions cannot close the first", () => {
  const h = host({ admission: "host" });
  h.apply("lead", submit("a"));
  const admit = grant => h.apply("@host", { kind: "admit", task: "a", grant }, ["a"]);
  const [start] = starts(admit("grant-a"));
  h.receipt(start, "accepted");
  const question = id => ({ kind: "question", id, to: "reviewer", body: "same-question" });
  h.apply("w1", park(start.intent, question("q1"), question("q2")));
  const answer = (replyTo, from = "reviewer") => h.apply(from, {
    kind: "post",
    mail: {
      kind: "answer", id: "answer-" + replyTo, from, to: "w1", task: "a",
      attempt: start.intent.attempt, replyTo, body: "answer/" + replyTo,
    },
  });
  assert.throws(() => answer("q2", "next"));
  answer("q2");
  assert.equal(h.task("a").status, "waiting");
  answer("q1");
  assert.equal(h.task("a").status, "ready");
  const [resume] = starts(admit("grant-b"));
  assert.equal(resume.intent.attempt, start.intent.attempt);
  assert.deepEqual([...resume.intent.messageIds].sort(), ["answer-q1", "answer-q2"]);
});

test("role-addressed questions follow ownership but named questions do not", () => {
  const h = host();
  h.apply("lead", submit("a"));
  const a = running(h, "a");
  h.apply("w1", park(a,
    { kind: "question", id: "role", to: "lead", body: "status", followOwner: true },
    { kind: "question", id: "personal", to: "lead", body: "approval" },
  ));
  h.apply("lead", { kind: "handoff", task: "a", epoch: h.task("a").epoch, to: "next" });
  const mail = id => h.state.mail.find(m => m.id === id);
  assert.equal(mail("role").to, "next");
  assert.equal(mail("personal").to, "lead");
  assert.equal(h.task("a").status, "waiting");
  assert.equal(h.task("a").current, a.attempt);
});

test("a rejected steer never consumes the earlier queued message or interrupts the recipient", () => {
  const h = host({ admission: "host" });
  const note = id => h.apply("lead", {
    kind: "post", mail: { kind: "note", id, from: "lead", to: "reviewer", body: "body/" + id },
  });
  const [first] = note("human").actions;
  assert.equal(first.intent.route, "queue");
  h.ctx.targets.reviewer = target("busy", ["steer", "queue"]);
  const [second] = note("followup").actions;
  assert.equal(second.intent.route, "steer");
  const after = h.receipt(second, "rejected");
  assert.equal(h.state.mail.find(m => m.id === "human").delivery, "pending");
  assert.ok(h.state.pending.some(a => a.id === first.id));
  assert.ok(after.actions.every(a => a.intent.kind === "deliver" && a.intent.route === "queue"));
});

test("accepting a plain notification creates no automatic reply", () => {
  const h = host({ admission: "host" });
  const [delivery] = h.apply("lead", {
    kind: "post", mail: { kind: "note", id: "notice", from: "lead", to: "reviewer", body: "update" },
  }).actions;
  assert.equal(delivery.intent.kind, "deliver");
  assert.deepEqual(h.receipt(delivery, "accepted").actions, []);
  assert.deepEqual(h.tick().actions, []);
  assert.deepEqual(h.state.mail.map(m => m.id), ["notice"]);
});

test("worker results around a pending approval keep separate ids and cannot answer it", () => {
  const h = host({ admission: "host", capacity: 3 });
  function assign(task, worker) {
    h.apply("lead", submit(task, worker));
    const [action] = starts(h.apply("@host", { kind: "admit", task, grant: "slot-" + task }, [task]));
    h.receipt(action, "accepted");
    return action.intent;
  }
  const a = assign("a", "w1");
  const b = assign("b", "w2");
  const c = assign("c", "w3");
  h.apply("w1", report(a.attempt, "same-output"));
  h.apply("w2", park(b, { kind: "question", id: "approval", to: "lead", body: "approve?" }));
  h.apply("w3", report(c.attempt, "same-output"));
  assert.notEqual(results(h.state, "a")[0].id, results(h.state, "c")[0].id);
  assert.equal(h.task("b").status, "waiting");
  assert.deepEqual(h.task("b").waitsFor, [{ kind: "question", id: "approval" }]);
  assert.ok(!h.state.mail.some(m => m.kind === "answer"));
});

test("a held owner is not woken after restart and the saved result remains queryable", () => {
  const h = host({ admission: "host" });
  h.apply("lead", submit("a"));
  const [start] = starts(h.apply("@host", { kind: "admit", task: "a", grant: "g" }, ["a"]));
  h.receipt(start, "accepted");
  h.ctx.targets.lead = target("held", ["wake"]);
  h.apply("w1", report(start.intent.attempt, "done"));
  h.release("g");
  const restored = h.restart();
  assert.deepEqual(restored.tick().actions, []);
  assert.equal(restored.task("a").result, "done");
  assert.equal(results(restored.state, "a").length, 1);
  restored.ctx.targets.lead = target("idle", ["wake"]);
  const deliveries = restored.tick().actions.filter(a => a.intent.kind === "deliver");
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].intent.message, results(restored.state, "a")[0].id);
  assert.equal(deliveries[0].intent.route, "wake");
  assert.deepEqual(restored.tick().actions, []);
});

test("competing plans for the last slot must be recomputed against the committed revision", () => {
  const h = host();
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b", "w2"));
  const request = event("dispatcher-b", "@host", { kind: "tick" });
  const ctx = { ...h.ctx, eligible: ["b"] };
  const competing = plan(h.state, request, ctx);
  assert.equal(starts(competing)[0].intent.task, "b");
  const committed = h.tick("a");
  assert.equal(competing.expectedRevision, committed.expectedRevision);
  assert.notEqual(competing.expectedRevision, h.state.revision);
  const reread = plan(h.state, request, ctx);
  assert.deepEqual(starts(reread), []);
  assert.ok(reread.reasons.some(r => r.code === "capacity"));
});

test("cross-scope input, unknown schemas, and forged senders cannot submit actions", () => {
  const h = host();
  const e = event("foreign", "lead", submit("a"));
  assert.throws(() => plan(h.state, { ...e, scope: "other" }, h.ctx));
  assert.throws(() => plan({ ...h.state, schema: 2 }, e, h.ctx));
  assert.throws(() => plan(h.state, { ...e, schema: 2 }, h.ctx));
  assert.throws(() => h.apply("next", {
    kind: "post", mail: { kind: "note", id: "note", from: "lead", to: "reviewer", body: "ref" },
  }));
  assert.deepEqual(h.state, empty());
});

test("a late report from an earlier turn cannot finish a resumed attempt", () => {
  const h = host();
  h.apply("lead", submit("parent"));
  const parent = running(h, "parent");
  h.apply("w1", park(parent, child("child", "w2")));
  const sub = running(h, "child");
  h.apply("w2", report(sub.attempt, "child done"));
  h.release(sub.grant);
  const current = running(h, "parent");
  const early = h.apply("w1", { ...report(parent.attempt, "too early"), grant: parent.grant });
  assert.ok(early.reasons.some(r => r.code === "stale"));
  assert.equal(h.task("parent").status, "active");
  h.release(current.grant);
  h.apply("w1", { ...report(current.attempt, "valid"), grant: current.grant });
  assert.equal(h.task("parent").result, "valid");
});

test("a claimed handoff never accepts the former owner's answer and waits for stop evidence", () => {
  const h = host();
  h.ctx.targets.lead = target("idle", ["wake"]);
  h.ctx.targets.next = target("idle", ["wake"]);
  h.apply("lead", submit("parent"));
  const parent = running(h, "parent");
  h.apply("w1", park(parent, { kind: "question", id: "q", to: "lead", body: "status", followOwner: true }));
  const responder = h.state.tasks.find(t => t.question === "q");
  const [oldAction] = starts(h.tick(responder.id));
  h.state.pending.find(a => a.id === oldAction.id).state = "inflight";
  const change = h.apply("lead", { kind: "handoff", task: "parent", epoch: 0, to: "next" });
  assert.deepEqual(starts(change), []);
  const cancel = change.actions.find(a => a.intent.kind === "cancel");
  h.receipt(oldAction, "accepted");
  h.apply("lead", report(oldAction.intent.attempt, "obsolete"));
  assert.equal(h.state.mail.some(m => m.kind === "answer"), false);
  h.receipt(cancel, "stopped");
  const [replacement] = starts(h.tick(...h.state.tasks.map(t => t.id)));
  assert.equal(replacement.intent.target, "next");
  assert.deepEqual(replacement.intent.messageIds, ["q"]);
});

test("a rejected old delivery is never re-queued after stop", () => {
  const h = host();
  h.ctx.targets.lead = target("busy", ["steer", "queue"]);
  h.apply("lead", submit("a"));
  const a = running(h, "a");
  const sent = h.apply("w1", park(a, { kind: "question", id: "q", to: "lead", body: "Review?" }));
  const d = sent.actions.find(a => a.intent.kind === "deliver");
  h.receipt(d, "unknown");
  h.apply("lead", { kind: "stop", task: "a", epoch: 0 });
  const after = h.receipt(d, "rejected");
  assert.equal(h.task("a").status, "cancelled");
  assert.ok(!after.actions.some(a => a.intent.kind === "deliver"));
  assert.equal(h.state.mail.find(m => m.id === "q").delivery, "suppressed");
});

test("a stopped attempt without provider cancellation can settle only with host evidence", () => {
  const h = host();
  h.ctx.targets.w1.caps.cancel = false;
  h.apply("lead", submit("a"));
  const a = running(h, "a");
  h.apply("lead", { kind: "stop", task: "a", epoch: 0 });
  const confirmed = { kind: "stopped", attempt: a.attempt, grant: a.grant };
  assert.throws(() => h.apply("w1", confirmed));
  h.apply("@host", { ...confirmed, grant: "not-this-turn" });
  assert.equal(h.task("a").status, "uncertain");
  h.apply("@host", confirmed);
  assert.equal(h.task("a").status, "cancelled");
  assert.equal(h.attempt(a.attempt).grant, undefined);
});

test("a host grant is a unique turn identity, not a recyclable slot label", () => {
  const h = host({ admission: "host" });
  h.apply("lead", submit("a"));
  h.apply("lead", submit("b"));
  const grant = (task, grant) => h.apply("@host", { kind: "admit", task, grant }, [task]);
  const [first] = starts(grant("a", "one"));
  assert.throws(() => h.release("one"));
  assert.throws(() => h.apply("w1", report(first.intent.attempt, "premature")));
  h.receipt(first, "accepted");
  h.apply("w1", report(first.intent.attempt, "actual"));
  h.release("one");
  assert.throws(() => grant("b", "one"));
  const [second] = starts(grant("b", "two"));
  h.release("one");
  assert.equal(h.attempt(second.intent.attempt).grant, "two");
});

test("late reports are also fenced if a multi-turn adapter omitted the grant", () => {
  const h = host();
  h.apply("lead", submit("p"));
  const p = running(h, "p");
  h.apply("w1", park(p, child("c", "w2")));
  const c = running(h, "c");
  h.apply("w2", report(c.attempt, "ok"));
  h.release(c.grant);
  const current = running(h, "p");
  const unsafe = h.apply("w1", report(current.attempt, "unattributable"));
  assert.ok(unsafe.reasons.some(r => r.code === "stale"));
  assert.equal(h.task("p").status, "active");
});
