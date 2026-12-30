import { readFileSync, writeFileSync } from "node:fs";

function insert(file, needle, extra) {
  const input = readFileSync(file, "utf8");
  const parts = input.split(needle);
  if (parts.length !== 2) throw new Error("Expected a unique pinned insertion point in " + file);
  writeFileSync(file, parts[0] + extra + needle + parts[1]);
}

const host = "Orchestrator.ts";
const test = "Orchestrator.control-reads.test.ts";
const shadow = process.argv[2] === "shadow";
if (shadow) {
  insert(test, 'import * as NodeSqlite from "node:sqlite";',
    'import { observeCompletion } from "./ak-consumer/observer.mjs";\n');
  insert(test, '    globalThis.__akT3 = trace;', `
    trace.observe = (parent, task, status, archived, deleted) => {
      trace.advice = observeCompletion(parent, task, status, archived, deleted);
    };
`);
} else {
  insert(test, 'import * as NodeSqlite from "node:sqlite";', 'import { writeFileSync as saveObservation } from "node:fs";\n');
  insert(test, '    const finished = yield* endWait("end-wait-finished-task");', `
    const snapshot = sql\`SELECT total_changes() AS changes,
      (SELECT count(*) FROM orchestration_v2_projection_messages) AS messages,
      (SELECT count(*) FROM orchestration_v2_projection_runs) AS runs,
      (SELECT count(*) FROM orchestration_v2_effect_outbox) AS outbox,
      (SELECT coalesce(sum(attempt_count),0) FROM orchestration_v2_effect_outbox) AS attempts\`;
    const trace = { before: (yield* snapshot)[0], allocations: 0, plans: 0, offers: 0 };
    globalThis.__akT3 = trace;
`);
  insert(test, '    assert.equal(finished.completionDelivery?.state, "claimed");', `
    delete globalThis.__akT3;
    saveObservation(process.env.AK_TRACE, JSON.stringify({
      ...trace, after: (yield* snapshot)[0], task: finished.status, delivery: finished.completionDelivery?.state
    }) + "\\n", { flag: "wx" });
`);
  insert(host, '    const taskDelivery = input.updatedTask.completionDelivery;', `
    if (globalThis.__akT3) {
      const trace = globalThis.__akT3;
      trace.plans++;
      trace.input = input.updatedTask.status;
      trace.observe?.(input.task.runId, input.updatedTask.id, input.updatedTask.status,
        input.parentProjection.thread.archivedAt !== null, input.parentProjection.thread.deletedAt !== null);
    }
`);
  insert(host, '    const messageId = yield* mapDelegatedCompletionError(', `
    if (globalThis.__akT3) globalThis.__akT3.allocations++;
`);
  insert(host, '    if (completionPlan === undefined) {', `
    if (globalThis.__akT3) {
      const delivery = completionPlan?.parentRun?.delegatedCompletion?.delivery;
      globalThis.__akT3.offer = completionPlan?.offer;
      globalThis.__akT3.reserved = !!delivery?.messageId &&
        delivery.taskIds.length === 1 && delivery.taskIds[0] === task.id;
    }
`);
  insert(host, '      yield* continuationRequests.offer({', `
      if (globalThis.__akT3) globalThis.__akT3.offers++;
`);
}
