interface LineageVersion {
  readonly scope: string
  readonly revision: number
  readonly epoch: number
}

export interface LineageDispatch {
  readonly id: string
  readonly previous: string | null
  readonly status: "pending" | "dispatched" | "completed" | "failed" | "circuit_broken"
  readonly worker: boolean
  readonly federated: boolean
}

export interface LineageResource {
  readonly id: string
  readonly origin: string
  readonly owner: string
  readonly former: readonly string[]
}

export interface LineageSnapshot extends LineageVersion {
  readonly complete: boolean
  readonly dispatches: readonly LineageDispatch[]
  readonly resources: readonly LineageResource[]
}

export interface FollowUpRequest {
  readonly dispatch: string
  readonly type: "status" | "dispatch" | "worker_done" | "merge_ready" | "escalation" |
    "handoff" | "decision_gate" | "question" | "heartbeat"
}

export interface FollowUpAuthority extends LineageVersion {
  readonly allowedDispatches: readonly string[]
}

export type FollowUpPlan =
  | { kind: "unknown"; reason: "missing" | "denied" | "stale" | "incomplete" | "invalid" }
  | { kind: "mailbox" | "steer"; dispatch: string }
  | { kind: "start"; dispatch: string; resource?: string }

/** Select the current receiver. The host must recheck authority and admit any new work. */
export declare function planFollowUp(snapshot: LineageSnapshot, request: FollowUpRequest,
  authority: FollowUpAuthority): FollowUpPlan
