import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { initialSnapshot, plan } from "agentkernel-scheduler/coordination";
import { openAllocator } from "agentkernel-scheduler/sqlite";
import { createPressure, updatePressure } from "agentkernel-scheduler/v2";

export function installedPressure(events) {
  let state = createPressure("account");
  return events.map(event => {
    state = updatePressure(state, { ...event, account: state.account, sequence: state.sequence + 1 });
    return state.pressure.limit ?? null;
  });
}

export function installed({ jobs, policy, limits, steps }) {
  const db = new DatabaseSync(":memory:");
  const scope = "project";
  const queue = openAllocator(db, "shared");
  const caps = { routes: ["queue"], lookup: true, dedup: true, cancel: true };
  const context = { admission: "host", capacity: jobs.length, eligible: [], nowMs: 0,
    targets: { worker: { state: "idle", caps }, lead: { state: "busy", caps } } };
  const owner = holder => ({ scope, holder, instance: "worker", authorized: true });
  const permits = new Map();
  let graph = initialSnapshot(scope);
  const apply = (actor, fact) => {
    const event = { schema: 1, scope, actor, id: String(graph.revision), fact };
    const decision = plan(graph, event, context);
    graph = decision.next;
    return decision.actions;
  };
  try {
    db.exec("CREATE TABLE starts(job TEXT PRIMARY KEY, cycle INTEGER NOT NULL, permit TEXT UNIQUE NOT NULL)");
    const log = db.prepare("INSERT INTO starts VALUES(?,?,?)");
    const observed = db.prepare("SELECT job FROM starts WHERE cycle=? ORDER BY rowid");
    queue.configure(1, Object.entries(limits).map(([id, capacity]) => ({ id, capacity, used: 0 })));
    for (const { id, parent, priority, needs } of jobs) {
      apply("lead", { kind: "submit", task: id, lane: parent, to: "worker", input: id, after: [] });
      queue.enqueue({ id, scope, holder: id, instance: "worker", parent, priority, tenant: scope,
        enqueuedAtMs: 0, needs: Object.entries(needs).map(([pool, units]) => ({ pool, units })) });
    }
    return steps.map((step, ordinal) => {
      context.nowMs = ordinal;
      for (const id of step.release ?? []) {
        const { grant, attempt } = permits.get(id);
        if (queue.observe(grant, "exited", owner(id))) {
          apply("worker", { kind: "report", attempt, outcome: "succeeded", result: id });
          apply("@host", { kind: "release", grant: grant.id });
        }
      }
      const blocked = jobs.flatMap(job => {
        if (step.denied?.includes(job.id)) return [{ id: job.id, code: "permission" }];
        if (step.blockedModels?.includes(job.model)) return [{ id: job.id, code: "quota" }];
        if (step.waiting?.includes(job.checkout)) return [{ id: job.id, code: "checkout" }];
        return [];
      });
      const cycle = { id: String(ordinal), policy, leaseMs: 30, budget: step.budget ?? 1,
        ...(step.named && { requested: step.named }) };
      for (let opportunity = 0; opportunity < cycle.budget; opportunity++) {
        let start;
        const before = graph;
        const allocation = queue.step(cycle, ordinal, grant => {
          const task = grant.request.id;
          context.eligible = [task];
          const actions = apply("@host", { kind: "admit", task, grant: grant.id });
          start = actions.find(a => a.intent.kind === "start");
          assert.equal(start.intent.task, task);
          assert.equal(start.intent.grant, grant.id);
          log.run(task, ordinal, grant.id);
          return !step.conflict?.includes(task);
        }, blocked);
        if (allocation.status !== "reserved") {
          graph = before;
          break;
        }
        const { grant } = allocation;
        const actor = owner(grant.request.id);
        assert.equal(queue.claim(grant, ordinal, actor), true);
        apply("@host", { kind: "receipt", action: start.id, evidence: "accepted" });
        assert.equal(queue.observe(grant, "running", actor), true);
        permits.set(grant.request.id, { grant, attempt: start.intent.attempt });
      }
      const used = Object.fromEntries(queue.read().pools.map(p => [p.id, p.used]));
      return { started: observed.all(ordinal).map(row => row.job), used };
    });
  } finally {
    queue.close();
    db.close();
  }
}
