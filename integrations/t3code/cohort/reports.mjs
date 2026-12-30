import { assessReport, canonical } from "agentkernel-scheduler/v2";
import { checkClaim } from "./owner.mjs";

export function knownBatch(events) {
  const task = events.find(({ event }) => event.type === "subagent.updated" &&
    event.payload.origin === "app_owned" && event.payload.remoteChild !== undefined)?.event.payload;
  if (!task?.runId) return null;
  const owner = events.findLast(({ event }) => event.type === "run.updated" &&
    event.payload.id === task.runId && event.payload.threadId === task.threadId)?.event.payload;
  if (!owner?.delegatedCompletion?.delivery) return null;
  return { task, owner };
}

function binding(scope, operation, task, owner) {
  const batch = owner?.delegatedCompletion?.delivery;
  if (!batch || !task?.remoteChild || owner.threadId !== scope || task.threadId !== scope ||
      task.runId !== owner.id || owner.delegatedCompletion.disposition !== "open" ||
      !Array.isArray(batch.taskIds) || !batch.taskIds.includes(task.id) ||
      batch.taskIds.length !== new Set(batch.taskIds).size) return null;
  return {
    scope, operation, attempt: task.id, grant: batch.messageId, generation: batch.generation,
    instance: canonical([task.remoteChild.environmentId, task.remoteChild.threadId]),
    version: canonical([owner.id, batch.taskIds]),
  };
}

function payload(task, stopped) {
  return { status: task.status, result: task.result, remoteRun: task.remoteResultRunId ?? null,
    model: task.executedModel ?? null, stopped };
}

export function assessBatchReplay(command, receipt, known, projection, authorized) {
  if (!authorized) return assessReport(null, { authorized: false, current: null });
  const { task, owner } = known ?? {};
  const currentOwner = projection?.runs.find(r => r.id === owner?.id);
  const currentTask = projection?.subagents.find(t => t.id === task?.id);
  const current = projection && binding(projection.thread.id, receipt.commandId, currentTask, currentOwner);
  const prior = binding(receipt.threadId, receipt.commandId, task, owner);
  if (!current || !prior) return assessReport(null, { authorized: true, current: null });
  return assessReport({
    binding: { ...prior, scope: command.parentThreadId, operation: command.commandId, attempt: command.taskId },
    result: payload(command, command.stoppedThere !== undefined),
  }, {
    authorized: true,
    current,
    prior: { binding: prior, result: payload(task, task.remoteChild.stoppedThere === true) },
  });
}

export function approved(runtime, stamp) {
  try {
    checkClaim(runtime, stamp);
    return true;
  } catch (error) {
    if (error.code !== "stale") throw error;
    return false;
  }
}

export function assessAcceptance(input, message, run, authorized) {
  if (!authorized) return assessReport(null, { authorized: false, current: null });
  const batch = run?.delegatedCompletion?.delivery;
  const origin = message?.delegatedCompletion;
  if (!batch || !origin || run.delegatedCompletion.disposition !== "open" ||
      !batch.taskIds?.length || !origin.taskIds?.length || !run.providerThreadId) {
    return assessReport(null, { authorized: true, current: null });
  }
  const bind = (scope, attempt, grant, block) => ({
    scope, operation: input.command.commandId, attempt, grant,
    instance: run.providerThreadId, generation: block.generation, version: canonical([...block.taskIds]),
  });
  const current = bind(run.threadId, run.id, batch.messageId, batch);
  const observed = bind(message.threadId, origin.parentRunId, message.id, origin);
  return assessReport({ binding: observed, result: { accepted: input.messageId } }, { authorized: true, current });
}
