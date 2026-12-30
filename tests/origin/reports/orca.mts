// stablyai/orca 8a238481be32889e88b0c8c1abe4bb4049069fea
// Copyright (c) 2026 Lovecast Inc. MIT, see ../ORCA-LICENSE.txt.
// src/main/runtime/orchestration/db/worker-dispatch/worker-dispatch-state.ts:2-11
export type WorkerDispatchState =
  | 'starting'
  | 'ready'
  | 'start_unknown'
  | 'failed'
  | 'succeeded'
  | 'stopping'
  | 'stop_unknown'
  | 'stopped'
  | 'abandoned'

// src/main/runtime/orchestration/workers/reports/worker-report-admission.ts:28-53
export type WorkerReportRefusal = {
  code: 'dispatch_inactive' | 'worker_identity_changed'
  reason: string
}

/** The one admission rule for a worker's lifecycle report or question: only a stop in flight mutes it. */
export function workerReportRefusal(args: {
  dispatchId: string
  from: string
  workerState: WorkerDispatchState | undefined
  processCurrent: boolean
}): WorkerReportRefusal | null {
  if (args.workerState === 'stopping') {
    return {
      code: 'dispatch_inactive',
      reason: `Dispatch ${args.dispatchId} is stopping; its worker cannot report until worker-stop settles.`
    }
  }
  if (!args.processCurrent) {
    return {
      code: 'worker_identity_changed',
      reason: `${args.from} is not the exact process that owns Dispatch ${args.dispatchId}.`
    }
  }
  return null
}
