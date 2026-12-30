import assert from "node:assert/strict";
import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";

const targets = Object.fromEntries(["review", "code", "tests"].map(name => [
  name, { state: "idle", caps: { routes: [], lookup: false, dedup: false, cancel: true } },
]));

export function host() {
  let state = initialSnapshot("origin");
  let sequence = 0;
  function apply(actor, fact, eligible = []) {
    const event = { schema: 1, scope: state.scope, id: String(++sequence), actor, fact };
    const decision = plan(state, event, { nowMs: 0, capacity: 2, admission: "kernel", targets, eligible });
    state = decision.next;
    return decision;
  }
  return {
    get state() { return state; },
    apply,
    start(task) {
      const { actions } = apply("@host", { kind: "tick" }, [task]);
      assert.equal(actions.length, 1);
      const [action] = actions;
      assert.equal(action.intent.task, task);
      apply("@host", { kind: "receipt", action: action.id, evidence: "accepted" });
      return action.intent;
    },
    complete(task) {
      const { id: attempt, grant } = state.attempts.find(a => a.task === task);
      const report = apply(task, { kind: "report", attempt, grant, outcome: "succeeded", result: task });
      assert.equal(report.next.tasks.find(t => t.id === task).status, "succeeded");
      apply("@host", { kind: "release", grant });
    },
  };
}

export function run(events) {
  const h = host();
  h.apply("lead", { kind: "submit", task: "review", lane: "review", to: "review", input: "", after: [] });
  const { attempt, grant } = h.start("review");
  const open = [
    { kind: "task", id: "code", to: "code", input: "", after: [] },
    { kind: "task", id: "tests", to: "tests", input: "", after: [] },
    { kind: "question", id: "Q", to: "lead", body: "Proceed?" },
  ];
  h.apply("review", { kind: "park", attempt, grant, open, waitFor: open.map(({ kind, id }) => ({ kind, id })) });
  h.start("code");
  h.start("tests");

  const ready = () => h.state.tasks.find(t => t.id === "review").status === "ready";
  const answers = () => h.state.mail.filter(m => m.kind === "answer" && m.replyTo === "Q");
  assert.equal(ready(), false);
  let advances = 0;
  return events.map((event, index) => {
    const wasReady = ready();
    let outcome = "applied";
    if (event.kind === "complete") {
      h.complete(event.task);
    } else if (event.kind === "progress") {
      const mail = { kind: "note", from: event.task, to: "lead", id: "progress-" + index, body: "90%" };
      h.apply(event.task, { kind: "post", mail });
      assert.ok(h.state.mail.some(m => m.id === mail.id && m.kind === "note"));
    } else if (event.kind === "answer") {
      const previous = structuredClone(h.state);
      const mail = { kind: "answer", from: "lead", to: "review", task: "review", attempt,
        id: "answer-" + index, body: event.body, replyTo: event.id };
      try {
        const decision = h.apply("lead", { kind: "post", mail });
        assert.deepEqual(decision.actions, []);
        assert.equal(answers().length, 1);
        if (answers()[0].id !== mail.id) {
          assert.equal(answers()[0].body, event.body);
          assert.deepEqual(h.state, { ...previous, revision: previous.revision + 1 });
          outcome = "duplicate";
        }
      } catch (error) {
        if (error.message !== "Conflicting answer") throw error;
        assert.deepEqual(h.state, previous);
        outcome = "conflict";
      }
    } else throw new TypeError("Unknown origin event");
    if (!wasReady && ready()) advances++;
    return { ready: ready(), advances, answer: answers()[0]?.body ?? null, outcome };
  });
}
