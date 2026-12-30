// G1 routes A and B. Adapted from stablyai/orca 8a238481be32889e88b0c8c1abe4bb4049069fea.
// Copyright (c) 2026 Lovecast Inc. See ORCA-LICENSE.txt.
// src/main/runtime/orchestration/db/tasks/task-store.ts:28-101,192-219
// src/main/runtime/orchestration/db/decision-gates/decision-gate-store.ts:22-164
// The fixture has no active Dispatch. Maps replace SQL rows and savepoints for serial events only.
export class OrcaTasks {
  tasks = new Map();
  gates = new Map();

  createTask(id, runId, deps = []) {
    if (!runId || this.tasks.has(id)) throw new RangeError("Invalid task or run");
    for (const depId of deps) {
      const dependency = this.tasks.get(depId);
      if (!dependency || dependency.run_id !== runId) {
        throw new RangeError(`Dependency task ${depId} must belong to run ${runId}`);
      }
    }
    const pending = deps.some(depId => this.tasks.get(depId).status !== "completed");
    const task = { id, run_id: runId, deps: [...deps], status: pending ? "pending" : "ready" };
    this.tasks.set(id, task);
    return task;
  }

  complete(completedTaskId) {
    const completed = this.tasks.get(completedTaskId);
    if (completed.status === "completed") return "duplicate";
    completed.status = "completed";
    for (const task of this.tasks.values()) {
      if (task.status !== "pending") continue;
      const deps = task.deps;
      if (!deps.includes(completedTaskId)) continue;
      const allDepsCompleted = deps.every(depId => {
        const dep = this.tasks.get(depId);
        return dep?.status === "completed";
      });
      if (allDepsCompleted) task.status = "ready";
    }
    return "applied";
  }

  createGate(id, taskId) {
    const task = this.tasks.get(taskId);
    if (!task || this.gates.has(id)) throw new RangeError("Invalid gate or task");
    this.gates.set(id, { task_id: taskId, status: "pending", resolution: null });
    if (task.status !== "completed") task.status = "blocked";
  }

  resolveGate(gateId, resolution) {
    const gate = this.gates.get(gateId);
    if (!gate) throw new RangeError("Unknown gate");
    if (typeof resolution !== "string") throw new TypeError("Expected a string answer");
    if (gate.status !== "pending") {
      return gate.status === "resolved" && gate.resolution === resolution ? "duplicate" : "conflict";
    }
    gate.status = "resolved";
    gate.resolution = resolution;
    const task = this.tasks.get(gate.task_id);
    if (task.status === "blocked" &&
        ![...this.gates.values()].some(g => g.task_id === task.id && g.status === "pending")) {
      const hasUnmetDeps = task.deps.some(dep => this.tasks.get(dep)?.status !== "completed");
      task.status = hasUnmetDeps ? "pending" : "ready";
    }
    return "applied";
  }
}

export function run(events) {
  const store = new OrcaTasks();
  const deps = ["code", "tests"];
  for (const id of deps) store.createTask(id, "origin");
  const review = store.createTask("review", "origin", deps);
  store.createGate("Q", review.id);
  let advances = 0;
  return events.map(event => {
    const before = review.status;
    let outcome;
    if (event.kind === "answer") {
      outcome = store.resolveGate(event.id, event.body);
    } else {
      if (!deps.includes(event.task)) throw new RangeError("Unknown prerequisite");
      if (event.kind === "complete") {
        outcome = store.complete(event.task);
      } else if (event.kind === "progress") {
        store.tasks.get(event.task).progress = event;
        outcome = "applied";
      } else throw new TypeError("Unknown event");
    }
    const ready = review.status === "ready";
    if (ready && before !== "ready") advances++;
    return { ready, advances, answer: store.gates.get("Q").resolution, outcome };
  });
}
