import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";

// Scripted host projection for both tests. No Paseo daemon or persistent store.
export function fixture() {
  const caps = { routes: ["queue"], cancel: false, lookup: false, dedup: false };
  const context = {
    admission: "host", capacity: 2, nowMs: 1, eligible: [],
    targets: { lead: { state: "held", caps }, reviewer: { state: "idle", caps } },
  };
  let state = initialSnapshot("demo");
  const starts = [];
  for (const task of ["a", "b"]) {
    const event = { schema: 1, scope: state.scope, id: "submit-" + task, actor: "lead" };
    state = plan(state, {
      ...event, fact: { kind: "submit", task, lane: "lead", to: "reviewer", input: "same", after: [] },
    }, context).next;
    const decision = plan(state, {
      ...event, id: "admit-" + task, actor: "@host",
      fact: { kind: "admit", task, grant: "slot-" + task },
    }, { ...context, eligible: [task] });
    const start = decision.actions.find(a => a.intent.kind === "start");
    if (!start) throw new Error("Expected host admission for " + task);
    const claimed = { ...start, state: "inflight" };
    state = {
      ...decision.next, revision: decision.next.revision + 1,
      pending: decision.next.pending.map(a => a.id === start.id ? claimed : a),
    };
    starts.push(claimed);
  }
  return { starts, state, context };
}
