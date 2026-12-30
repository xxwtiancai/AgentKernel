// Lovecast Inc., 8a238481be32889e88b0c8c1abe4bb4049069fea. MIT in ../ORCA-LICENSE.txt.
type TaskStatus = string
type TaskRow = { id: string; status: TaskStatus; run_id: string }
type Dispatch = { id: string; task_id: string; status: string; failure_count: number; last_failure: string | null }
type Placement = { state: string; dispatch_id: string | null; environment_id: string }
type RemoteDispatchRow = Dispatch & { worker_state: string | null; task_settled_here: number }
type OrchestrationError = RangeError
type OrchestrationDb = {
  db: { prepare(sql: string): { get(id: string): unknown } }
  placement?: Placement
  decisionGates: { listGates(opts: { taskId: string }): Array<{ status: string }> }
  dispatches: {
    getDispatchContext(id: string): Dispatch | undefined
    getDispatchContextById(id: string): Dispatch | undefined
  }
  workerDispatches: { getWorkerDispatch(id: string): { state: string } | undefined }
  tasks: { getTask(id: string): TaskRow | undefined }
}

const DISPATCH_CIRCUIT_BREAK_FAILURES = 3
const ABANDONED_HERE = 2
function taskNotStartableError(_db: OrchestrationDb, why: string, _task: TaskRow, _retry?: string, _failures?: number) {
  return new RangeError(why)
}
function getLiveRemotePlacement(db: OrchestrationDb, _id: string) { return db.placement }
function retireRemotePlacement(db: OrchestrationDb, _id: string) { delete db.placement }
function getRemoteDispatch(db: OrchestrationDb, id: string) {
  return db.db.prepare('SELECT task_id FROM remote_dispatches WHERE dispatch_id = ?').get(id) as RemoteDispatchRow | undefined
}

export function isRemoteAttemptSettledForRetry(
  record: Pick<RemoteDispatchRow, 'status' | 'worker_state' | 'task_settled_here'>
): boolean {
  return (
    record.status !== 'circuit_broken' &&
    (record.task_settled_here === ABANDONED_HERE ||
      (record.worker_state === null
        ? record.status === 'failed'
        : ['failed', 'stopped', 'abandoned'].includes(record.worker_state)))
  )
}

export function claimTaskForStart(
  db: OrchestrationDb,
  task: TaskRow,
  start: { retryOf?: string; onServer?: string; retriesAttemptHere?: boolean }
): { priorFailures: number } {
  const placement = getLiveRemotePlacement(db, task.id)
  if (placement?.state === 'reserved') {
    throw taskNotStartableError(
      db,
      `Task ${task.id} is ${task.status}; only a ready Task can start.`,
      task
    )
  }
  if (db.decisionGates.listGates({ taskId: task.id }).some((gate) => gate.status === 'pending')) {
    throw taskNotStartableError(
      db,
      `Task ${task.id} has a pending decision gate; it cannot start until that gate is answered.`,
      task,
      start.retryOf
    )
  }
  const remotePrior =
    start.retryOf && placement?.dispatch_id === start.retryOf
      ? getRemoteRetryPrior(db, start.retryOf)
      : undefined
  if (remotePrior?.status === 'circuit_broken') {
    throw circuitBrokenError(
      db,
      task,
      start.retryOf!,
      DISPATCH_CIRCUIT_BREAK_FAILURES,
      remotePrior.last_failure
    )
  }
  // A retry of an attempt that ran here is checked as a retry here, wherever it is placed.
  if (start.onServer !== undefined && !start.retriesAttemptHere) {
    if (start.retryOf === undefined) {
      requireReadyTask(db, task)
      return { priorFailures: 0 }
    }
    // The server checks the rest of the retry chain on its own attempt; here it must be the Task's latest.
    if (placement?.dispatch_id !== start.retryOf) {
      throw retryRefused(
        db,
        task,
        start.retryOf,
        notLatestReason(placement?.dispatch_id ?? db.dispatches.getDispatchContext(task.id)?.id)
      )
    }
    if (placement.environment_id !== start.onServer) {
      throw retryRefused(
        db,
        task,
        start.retryOf,
        `it ran on a different paired server than --on names. See which one with \`orca orchestration worker-show --dispatch ${start.retryOf}\``
      )
    }
    requireRetryableStatus(db, task, start.retryOf, ['failed', 'blocked'])
    return { priorFailures: 0 }
  }
  let priorFailures = 0
  if (remotePrior && start.retryOf) {
    // The Task's latest attempt ran on a paired server: a retry here follows it by the same rule.
    if (!isRemoteAttemptSettledForRetry(remotePrior)) {
      throw retryRefused(
        db,
        task,
        start.retryOf,
        unsettledReason(start.retryOf, remotePrior.worker_state, remotePrior.status)
      )
    }
    requireRetryableStatus(db, task, start.retryOf, ['failed', 'blocked'])
  } else if (start.retryOf) {
    const prior = db.dispatches.getDispatchContextById(start.retryOf)
    const priorWorker = db.workerDispatches.getWorkerDispatch(start.retryOf)
    const latest = db.dispatches.getDispatchContext(task.id)
    if (prior?.task_id === task.id && prior.status === 'circuit_broken') {
      throw circuitBrokenError(db, task, start.retryOf, prior.failure_count, prior.last_failure)
    }
    // An attempt that ran on a paired server has no local row.
    const priorTaskId = prior?.task_id ?? getRemoteDispatch(db, start.retryOf)?.task_id
    if (!priorTaskId) {
      throw retryRefused(db, task, start.retryOf, 'no Dispatch has that id')
    }
    if (priorTaskId !== task.id) {
      throw retryRefused(db, task, start.retryOf, otherTaskReason(db, task, priorTaskId))
    }
    // A later attempt on a paired server, not the local one named, is the Task's latest.
    if (!prior || latest?.id !== prior.id || placement?.dispatch_id != null) {
      throw retryRefused(
        db,
        task,
        start.retryOf,
        notLatestReason(placement?.dispatch_id ?? latest?.id)
      )
    }
    // Context-only Dispatches have no worker row; read settlement from the Dispatch itself.
    const priorSettled = priorWorker
      ? ['failed', 'stopped', 'abandoned'].includes(priorWorker.state)
      : prior.status === 'failed'
    if (!priorSettled) {
      throw retryRefused(
        db,
        task,
        start.retryOf,
        unsettledReason(start.retryOf, priorWorker?.state ?? null, prior.status)
      )
    }
    // A worker that exited put its Task back to ready; retrying from it is retrying that attempt.
    requireRetryableStatus(db, task, start.retryOf, ['failed', 'blocked', 'ready'])
    // Only a retry chain inherits failures; a fresh start after a worker exit keeps its own count.
    priorFailures = prior.failure_count
  } else {
    requireReadyTask(db, task)
  }
  retireRemotePlacement(db, task.id)
  return { priorFailures }
}

type RemoteRetryPrior = Pick<
  RemoteDispatchRow,
  'status' | 'worker_state' | 'last_failure' | 'task_settled_here'
>

function getRemoteRetryPrior(
  db: OrchestrationDb,
  dispatchId: string
): RemoteRetryPrior | undefined {
  // Narrow projection avoids reading large last_report blobs on retry claims.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: explicit column projection matches RemoteRetryPrior.
  return db.db
    .prepare(
      'SELECT status, worker_state, last_failure, task_settled_here FROM remote_dispatches WHERE dispatch_id = ?'
    )
    .get(dispatchId) as RemoteRetryPrior | undefined
}

function circuitBrokenError(
  db: OrchestrationDb,
  task: TaskRow,
  retryOf: string,
  failureCount: number,
  lastFailure: string | null
) {
  return taskNotStartableError(
    db,
    `Task ${task.id} failed ${failureCount} times, so Orca will not retry it again (last error: ${lastFailure ?? 'unknown'}). Report the failure to the user instead of retrying.`,
    task,
    retryOf,
    failureCount
  )
}

function requireReadyTask(db: OrchestrationDb, task: TaskRow): void {
  if (task.status !== 'ready') {
    throw taskNotStartableError(
      db,
      `Task ${task.id} is ${task.status}; only a ready Task can start.`,
      task
    )
  }
}

function requireRetryableStatus(
  db: OrchestrationDb,
  task: TaskRow,
  retryOf: string,
  retryable: TaskStatus[]
): void {
  if (!retryable.includes(task.status)) {
    const allowed = `${retryable.slice(0, -1).join(', ')} or ${retryable.at(-1)}`
    const restart = task.status === 'ready' ? '. Start it without --retry-of' : ''
    throw retryRefused(
      db,
      task,
      retryOf,
      `the Task is ${task.status}, and --retry-of only retries a ${allowed} Task${restart}`
    )
  }
}

function otherTaskReason(db: OrchestrationDb, task: TaskRow, priorTaskId: string): string {
  const priorRunId = db.tasks.getTask(priorTaskId)?.run_id
  return priorRunId === undefined || priorRunId === task.run_id
    ? `it is an attempt of Task ${priorTaskId}. To retry it, pass --task ${priorTaskId}`
    : `it is an attempt of Task ${priorTaskId} in Run ${priorRunId}, not Run ${task.run_id}. To retry it, pass both --run ${priorRunId} and --task ${priorTaskId}; to stay in Run ${task.run_id}, name a Dispatch of Task ${task.id}`
}

function notLatestReason(latestId: string | undefined): string {
  return latestId
    ? `Dispatch ${latestId} is the Task's latest attempt. Retry with --retry-of ${latestId} once its worker has failed, stopped or been abandoned`
    : 'the Task has no attempt that can be retried. Start it without --retry-of once it is ready'
}

function unsettledReason(retryOf: string, workerState: string | null, status: string): string {
  if (workerState === 'succeeded') {
    return `its worker succeeded, and --retry-of only retries a failed, stopped or abandoned worker. To have it rework its result, send it a follow-up with \`orca orchestration send --to dispatch:${retryOf} --subject "<topic>" --body "<what to change>"\``
  }
  return workerState === null
    ? `that Dispatch is ${status}, and --retry-of only retries a failed one`
    : `its worker is ${workerState}. Wait for its worker_done or end it with \`orca orchestration worker-stop --dispatch ${retryOf}\`, then retry`
}

function retryRefused(
  db: OrchestrationDb,
  task: TaskRow,
  retryOf: string,
  reason: string
): OrchestrationError {
  return taskNotStartableError(
    db,
    `Task ${task.id} cannot retry from Dispatch ${retryOf}: ${reason}.`,
    task,
    retryOf
  )
}
