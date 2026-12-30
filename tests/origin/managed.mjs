import assert from "node:assert/strict";
import { createDomain, decide } from "agentkernel-scheduler/v2";

export function run(events) {
  const targets = Object.fromEntries(["code", "tests", "review"].map(name => [
    name, { state: "idle", caps: { routes: [], lookup: false, dedup: false, cancel: true }, instance: name },
  ]));
  let state = createDomain("origin");
  let seq = 0;
  function apply(actor, fact) {
    const event = { schema: 2, scope: state.graph.scope, actor, id: String(++seq), fact };
    const d = decide(state, event, {
      mode: "L2", policy: "v1", generation: 1, nowMs: 0, namespace: "origin", capacity: 2,
      principal: actor, instance: actor, authorized: true, targets,
    });
    state = d.next;
    return d;
  }
  for (const task of ["code", "tests", "review"]) {
    apply("lead", { kind: "submit", task, lane: task, to: task, input: "",
      after: task === "review" ? ["code", "tests"] : [] });
  }
  apply("lead", { kind: "gate", task: "review", id: "Q", to: "lead", epoch: 0 });
  const starts = apply("@host", { kind: "tick" }).actions;
  assert.deepEqual(starts.map(a => a.intent.task), ["code", "tests"]);
  for (const a of starts) apply("@host", { kind: "receipt", action: a.id, evidence: "accepted" });
  const isReady = () => state.graph.tasks.find(t => t.id === "review").status === "ready";
  assert.equal(isReady(), false);
  let advances = 0;
  return events.map((event, i) => {
    const before = state;
    const previous = isReady();
    let outcome = "applied";
    if (event.kind === "answer") {
      const d = apply("lead", { kind: "resolve", id: event.id, body: event.body });
      outcome = d.outcome;
      if (outcome !== "applied") {
        assert.deepEqual(d.actions, []);
        assert.deepEqual(state, before);
      }
    } else if (event.kind === "complete") {
      const { attempt, grant } = starts.find(a => a.intent.task === event.task).intent;
      apply(event.task, { kind: "report", attempt, grant, outcome: "succeeded", result: event.task });
      apply("@host", { kind: "release", grant });
    } else {
      apply(event.task, { kind: "post", mail: { kind: "note", id: "p" + i,
        from: event.task, to: "lead", body: "90%" } });
    }
    if (!previous && isReady()) advances++;
    return { ready: isReady(), advances, answer: state.gates[0].answer ?? null, outcome };
  });
}
