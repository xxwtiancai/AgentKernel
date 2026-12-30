export interface EnvironmentKey {
  readonly environmentId: string
  readonly instance: string
  readonly pairGeneration: number
}

export interface PlacementScope {
  readonly scope: string
  readonly principal: string
  readonly project: string
  readonly provider: string
}

export interface PlacementRequest extends PlacementScope {
  readonly target?: EnvironmentKey
  readonly tags?: readonly string[]
  readonly capabilities?: readonly string[]
}

export interface EnvironmentCandidate extends EnvironmentKey {
  readonly connected: boolean
  readonly heartbeatUntilMs: number
  readonly tags: readonly string[]
  readonly capabilities: readonly string[]
  readonly weight: number
  readonly alwaysOn?: boolean
  readonly receivedAt?: number
  readonly resources: {
    readonly sampledAt: number
    readonly cpuUtilization: number | null
    readonly cpuCount: number
    readonly availableMemoryBytes: number
    readonly totalMemoryBytes: number
  } | null
}

export interface PlacementFacts extends PlacementScope {
  readonly revision: number
  readonly nowMs: number
  readonly complete: boolean
  readonly candidates: readonly EnvironmentCandidate[]
  readonly permitted: readonly EnvironmentKey[]
  readonly explicit?: EnvironmentKey
  readonly comparableClocks?: boolean
  readonly policy?: "always-on" | "capacity"
}

export type Placement =
  | { readonly kind: "selected"; readonly revision: number; readonly target: EnvironmentKey }
  | { readonly kind: "denied"; readonly reason: "scope" | "explicit" | "permission" | "pairing" }
  | { readonly kind: "wait"; readonly reason: "offline" | "incomplete" | "unavailable" }

export interface RemoteOperation extends PlacementScope {
  readonly session: string
  readonly task: string
  readonly attempt: string
  readonly requestId: string
  readonly inputDigest: string
  readonly target: EnvironmentKey
}

export interface RemoteAuthority {
  readonly operation: RemoteOperation
  readonly authorized: boolean
  readonly connectionGeneration: number
  readonly retryAuthorized: boolean
  readonly writerFenced: boolean
}

export interface RemoteDispatch {
  readonly status: "pending" | "dispatched" | "completed" | "failed" | "circuit_broken"
  readonly workerState: "pending" | "running" | "succeeded" | "failed" | "stopped" | "abandoned" | null
  readonly taskSettledHere: 0 | 1 | 2
}

interface RemoteReceipt {
  readonly connectionGeneration: number
  readonly key: string
  readonly sequence: number
  readonly target: EnvironmentKey
  readonly complete: boolean
}
export type RemoteObservation = RemoteReceipt & (
  | { readonly kind: "missing" }
  | { readonly kind: "running"; readonly remoteTask: string }
  | { readonly kind: "report"; readonly remoteTask: string; readonly dispatch: RemoteDispatch }
)

export interface RemoteAttempt {
  readonly attachedGeneration?: number
  readonly key: string
  readonly operation: RemoteOperation
  readonly phase: "unknown" | "attached" | "complete" | "retry" | "circuit_broken"
  readonly sequence: number
  readonly receipt: string | null
  readonly remoteTask?: string
  readonly connectionGeneration?: number
}
export interface RemoteDecision {
  readonly kind: "reattach" | "retry" | "complete" | "circuit_broken" | "unknown" | "duplicate" |
    "late" | "denied" | "conflict"
  readonly next: RemoteAttempt
}

export declare function selectEnvironment(request: PlacementRequest, facts: PlacementFacts): Placement
export declare function trackRemote(operation: RemoteOperation): RemoteAttempt
export declare function reconcileRemote(state: RemoteAttempt, observation: RemoteObservation,
  authority: RemoteAuthority): RemoteDecision
