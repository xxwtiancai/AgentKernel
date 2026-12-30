import type { Facts } from "./domain.js"
import type { Connection, SQLiteOptions } from "./sqlite.js"

/** Captured at dispatch. Never infer this identity from a later review. */
export interface OperationBinding {
  readonly scope: string
  readonly generation: number
  readonly action: string
  readonly target: string
  readonly instance: string
  readonly memberGeneration?: number
  readonly sendGeneration?: number
}
export interface OperationEvidence {
  readonly binding: OperationBinding
  readonly evidence: "accepted" | "rejected" | "stopped" | "unknown"
}
export interface OperationCursor {
  readonly binding: OperationBinding
  /** Current writer authority, independent of the original dispatch. */
  readonly writerGeneration: number
  readonly policy: string
  readonly revision: number
  readonly version: number
}
type Finding = "expired" | "missing" | "unavailable" | "inconclusive"
export type OperationReview = { id: string; cursor: OperationCursor; reference: string } & (
  | { kind: "note"; reason: Finding }
  | { kind: "accept-risk" | "reconcile" }
)
export type OperationPermission = "inspect" | "track" | "recover" | OperationReview["kind"]
export interface OperationAccess {
  readonly scope: string
  readonly operator: string
  readonly facts: Facts
  readonly permissions: readonly OperationPermission[]
}
export interface OperationsOptions {
  readonly store?: SQLiteOptions
  readonly current: () => OperationAccess
  readonly reviewWithinMs: number
  /** Read an independently authenticated record by immutable reference. */
  readonly verify?: (reference: string) => OperationEvidence | undefined
}
export interface OperationEntry {
  readonly cursor: OperationCursor
  readonly state: OperationCase["state"]
  readonly operator: string
  readonly hostInstance: string
  readonly atMs: number
  readonly reviewByMs: number
  readonly kind: "track" | OperationReview["kind"]
  readonly id?: string
  readonly reference?: string
  readonly reason: "interrupted" | "unknown" | "awaiting-stop" | Finding
  readonly evidence: OperationEvidence["evidence"]
  readonly observedGeneration?: number
  readonly observedSendGeneration?: number
  readonly decisionId?: string
}
export interface OperationCase {
  readonly cursor: OperationCursor
  readonly kind: "start" | "resume" | "cancel" | "deliver"
  readonly state: "ready" | "inflight" | "unknown"
  readonly redeliveryUntilMs?: number
  readonly task?: string
  readonly attempt?: string
  readonly grant?: string
  readonly message?: string
  readonly reason: OperationEntry["reason"]
  readonly latest?: OperationEntry
  readonly reviewByMs?: number
  readonly next: "track" | "reconcile" | "escalate"
  readonly allowed: readonly OperationReview["kind"][]
}
export interface Operations {
  /** Call only after fencing interrupted writers. */
  recover(): readonly OperationCase[]
  /** Register existing unknown actions without interrupting live dispatches. */
  track(): readonly OperationCase[]
  inspect(): readonly OperationCase[]
  history(action: string): readonly OperationEntry[]
  review(command: OperationReview): OperationEntry
  close(): void
}
export declare function openOperations(db: Connection, scope: string, options: OperationsOptions): Operations
