import test from "node:test";
import assert from "node:assert/strict";
import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";

const endpoint = (state = "idle", routes = ["wake"]) => ({
  state, caps: { routes, cancel: true, dedup: false, lookup: true },
});
const starts = action => ["start", "resume"].includes(action.intent.kind);
const carries = id => ({ intent }) => intent.kind === "deliver"
  ? intent.message === id
  : intent.messageIds?.includes(id) === true;
const report = (attempt, result, outcome = "succeeded") => ({ kind: "report", attempt, result, outcome });
const control = kind => ({ kind, task: "job", epoch: 0 });
const question = { kind: "question", id: "q", to: "lead", body: "Review?", followOwner: true };

function host() {
  let snapshot = initialSnapshot("project");
  let sequence = 0;
  const targets = { lead: endpoint(), next: endpoint(), worker: endpoint(), other: endpoint() };
  const apply = (actor, fact, eligible = []) => {
    const event = { schema: 1, id: String(++sequence), scope: snapshot.scope, actor, fact };
    const decision = plan(snapshot, event, { admission: "kernel", nowMs: 1, capacity: 1, targets, eligible });
    snapshot = decision.next;
    return decision;
  };
  const receipt = (action, evidence) => apply("@host", { kind: "receipt", action: action.id, evidence });
  const tick = (...eligible) => apply("@host", { kind: "tick" }, eligible);
  const submit = (task, to) => apply("lead", { kind: "submit", task, to, lane: "A", after: [], input: task });
  return {
    targets, apply, receipt, tick, submit,
    get state() { return snapshot; },
    release: grant => apply("@host", { kind: "release", grant }),
    running() {
      submit("job", "worker");
      const start = tick("job").actions.find(starts);
      receipt(start, "accepted");
      return start.intent;
    },
    park({ attempt, grant }, open = [question]) {
      return apply("worker", { kind: "park", attempt, grant, open, waitFor: [{ kind: "question", id: "q" }] });
    },
  };
}

for (const reserved of [false, true]) {
  test(`handoff redirects an owner question before the responder is claimed (reserved=${reserved})`, () => {
    const h = host();
    const job = h.running();
    h.park(job);
    const original = h.state.tasks.find(t => t.question === "q");
    assert.equal(original.target, "lead");
    if (reserved) {
      const start = h.tick(original.id).actions.find(starts);
      assert.equal(start.intent.target, "lead");
    }
    h.apply("lead", { ...control("handoff"), to: "next" });
    h.tick(...h.state.tasks.map(t => t.id));
    const actions = h.state.pending.filter(carries("q"));
    assert.equal(actions.length, 1);
    const [response] = actions;
    assert.equal(response.intent.target, "next");
    assert.ok(starts(response));
    h.receipt(response, "accepted");
    h.apply("next", report(response.intent.attempt, "reviewed"));
    h.release(response.intent.grant);
    const answers = h.state.mail.filter(m => m.kind === "answer" && m.replyTo === "q");
    assert.deepEqual(answers.map(m => m.from), ["next"]);
    const resume = h.tick("job").actions.find(starts);
    assert.equal(resume.intent.attempt, job.attempt);
    assert.deepEqual(resume.intent.messageIds, [answers[0].id]);
  });
}

test("a retry cannot start a notification turn for the superseded failure", () => {
  const h = host();
  const job = h.running();
  h.apply("worker", report(job.attempt, "obsolete failure", "failed"));
  const failure = h.state.mail.find(m => m.kind === "result" && m.attempt === job.attempt);
  const notice = h.state.tasks.find(t => t.notice === failure.id);
  assert.ok(notice);
  h.release(job.grant);
  h.apply("lead", control("retry"));
  h.tick(notice.id);
  assert.equal(h.state.mail.find(m => m.id === failure.id).delivery, "suppressed");
  assert.ok(!h.state.pending.some(carries(failure.id)));
  const retry = h.tick("job").actions.find(starts);
  assert.notEqual(retry.intent.attempt, job.attempt);
});

for (const cancellable of [false, true]) {
  test(`a stopped worker cannot open new questions while the stop is uncertain (cancel=${cancellable})`, () => {
    const h = host();
    h.targets.worker.caps.cancel = cancellable;
    const job = h.running();
    const stop = h.apply("lead", control("stop"));
    if (cancellable) h.receipt(stop.actions.find(a => a.intent.kind === "cancel"), "unknown");
    assert.equal(h.state.tasks.find(t => t.id === "job").status, "uncertain");
    let decision;
    try {
      decision = h.apply("worker", { kind: "post", mail: {
        ...question, from: "worker", task: "job", attempt: job.attempt,
      } });
    } catch (error) {
      assert.ok(error instanceof Error);
    }
    if (decision) assert.ok(decision.reasons.some(r => r.code === "stale"));
    assert.ok(!h.state.mail.some(m => m.id === "q"));
    assert.ok(!h.state.tasks.some(t => t.question === "q"));
    assert.ok(!h.state.pending.some(carries("q")));
  });
}

test("cancelling an unclaimed start preserves its note strictly for the original recipient", () => {
  const h = host();
  h.apply("lead", { kind: "post", mail: {
    kind: "note", id: "note", from: "lead", to: "worker", body: "private context",
  } });
  h.submit("job", "worker");
  const first = h.tick("job").actions.find(starts);
  assert.deepEqual(first.intent.messageIds, ["note"]);
  h.apply("lead", control("stop"));
  assert.ok(!h.state.pending.some(a => a.id === first.id));
  h.submit("different", "other");
  const other = h.tick("different").actions.find(starts);
  assert.deepEqual(other.intent.messageIds, []);
  h.receipt(other, "rejected");
  h.submit("replacement", "worker");
  const replacement = h.tick("replacement").actions.find(starts);
  assert.deepEqual(replacement.intent.messageIds, ["note"]);
  h.receipt(replacement, "accepted");
  assert.equal(h.state.mail.find(m => m.id === "note").delivery, "accepted");
  assert.ok(!h.state.pending.some(carries("note")));
});

for (const consumed of [false, true]) {
  test(`an answer arriving before park unlocks the wait without duplicate delivery (consumed=${consumed})`, () => {
    const h = host();
    const job = h.running();
    h.targets.lead = endpoint("busy", ["queue"]);
    h.targets.worker = endpoint("busy", ["queue"]);
    const ask = h.apply("worker", { kind: "post", mail: {
      ...question, from: "worker", task: "job", attempt: job.attempt,
    } });
    h.receipt(ask.actions.find(carries("q")), "accepted");
    const reply = h.apply("lead", { kind: "post", mail: {
      kind: "answer", id: "answer", from: "lead", to: "worker", task: "job",
      attempt: job.attempt, replyTo: "q", body: "reviewed",
    } });
    if (consumed) h.receipt(reply.actions.find(carries("answer")), "accepted");
    h.targets.worker = endpoint();
    h.park(job, []);
    const resume = h.tick("job").actions.find(starts);
    assert.equal(resume.intent.kind, "resume");
    assert.equal(resume.intent.attempt, job.attempt);
    assert.equal(h.state.pending.filter(carries("answer")).length, consumed ? 0 : 1);
  });
}

test("a rejected notification start does not manufacture endless wake-up tasks", () => {
  const h = host();
  const task = h.running();
  h.apply("worker", report(task.attempt, "verified"));
  h.release(task.grant);
  const notice = h.state.tasks.find(t => t.notice);
  const [start] = h.tick(notice.id).actions;
  h.receipt(start, "rejected");
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(h.tick(...h.state.tasks.map(t => t.id)).actions, []);
  }
  assert.equal(h.state.tasks.filter(t => t.notice).length, 1);
  assert.equal(h.state.mail.find(m => m.id === notice.notice).delivery, "rejected");
  assert.equal(h.state.tasks.find(t => t.id === "job").result, "verified");
});

test("notification-only turns never turn a receipt into an automatic conversation", () => {
  const h = host();
  const task = h.running();
  h.apply("worker", report(task.attempt, "verified"));
  h.release(task.grant);
  const notice = h.state.tasks.find(t => t.notice);
  const [start] = h.tick(notice.id).actions;
  h.receipt(start, "accepted");
  h.apply("lead", report(start.intent.attempt, "thanks"));
  h.release(start.intent.grant);
  assert.equal(h.state.mail.length, 1);
  assert.equal(h.state.tasks.length, 2);
  assert.deepEqual(h.tick(...h.state.tasks.map(t => t.id)).actions, []);
});

test("a task cannot awaken a second responder after an out-of-band reply", () => {
  const h = host();
  const task = h.running();
  h.park(task);
  const responder = h.state.tasks.find(t => t.question === "q");
  h.apply("lead", { kind: "post", mail: { id: "manual", kind: "answer", from: "lead",
    to: "worker", task: "job", attempt: task.attempt, body: "answered", replyTo: "q" } });
  assert.equal(h.state.tasks.find(t => t.id === responder.id).status, "cancelled");
  const resume = h.tick(responder.id, "job").actions.find(starts);
  assert.equal(resume.intent.kind, "resume");
  assert.deepEqual(resume.intent.messageIds, ["manual"]);
});

test("network replay needs a live dedup key and reuses the exact original delivery", () => {
  const h = host();
  h.targets.other = endpoint("busy", ["queue"]);
  const [delivery] = h.apply("worker", { kind: "post",
    mail: { id: "msg", kind: "note", from: "worker", to: "other", body: "ref" } }).actions;
  h.receipt(delivery, "unknown");
  const retried = { kind: "redeliver", action: delivery.id, validUntilMs: 100 };
  assert.throws(() => h.apply("worker", retried));
  assert.deepEqual(h.apply("@host", retried).actions, []);
  h.targets.other.caps.dedup = true;
  assert.deepEqual(h.apply("@host", { ...retried, validUntilMs: 1 }).actions, []);
  h.targets.other.state = "held";
  assert.deepEqual(h.apply("@host", retried).actions, []);
  h.targets.other.state = "busy";
  const decision = h.apply("@host", retried);
  assert.deepEqual(decision.actions, [{ ...delivery, redeliveryUntilMs: 100 }]);
  assert.deepEqual(h.state.pending, decision.actions);
  assert.deepEqual(h.apply("@host", retried).actions, []);
  h.receipt(delivery, "accepted");
  assert.equal(h.state.mail.length, 1);
  assert.equal(h.state.mail[0].delivery, "accepted");
});

test("a lost role-addressed message cannot be replayed to its former owner", () => {
  const h = host();
  h.targets.lead = endpoint("busy", ["queue"]);
  h.targets.lead.caps.dedup = true;
  const task = h.running();
  const [delivery] = h.park(task).actions;
  h.receipt(delivery, "unknown");
  h.apply("lead", { ...control("handoff"), to: "next" });
  const retry = h.apply("@host", { kind: "redeliver", action: delivery.id, validUntilMs: 200 });
  assert.deepEqual(retry.actions, []);
  assert.equal(h.state.pending.find(a => a.id === delivery.id).state, "unknown");
});
