import type { Connection } from "./sqlite.js"
import type { WorkCandidate, WorkPool, SelectionCursor, SelectionPolicy } from "./selection.js"

interface AllocationOwner {
  readonly scope: string
  readonly holder: string
  readonly instance: string
}
export interface AllocationIdentity extends AllocationOwner {
  readonly authorized: boolean
}
export interface AllocationRequest extends Omit<WorkCandidate, "order" | "deferred">, AllocationOwner {
  readonly turnPool?: string
}
export interface AllocationQueueFullError extends RangeError {
  readonly code: "queue_full"
  readonly limit: 10000
}
export interface AllocationCycle {
  readonly id: string
  readonly budget: number
  readonly leaseMs: number
  readonly policy?: SelectionPolicy
  readonly agingMs?: number
  readonly requested?: string
}
export interface AllocationGrant {
  readonly id: string
  readonly request: AllocationRequest
  readonly expiresAtMs: number
}
export interface AllocationReceipt {
  readonly watermark: number
  readonly grants: readonly AllocationGrant[]
  readonly closed: boolean
}
export type AllocationStep = {
  readonly receipt: AllocationReceipt
  readonly reasons: readonly { id: string; code: string; pool?: string }[]
} & (
  | { readonly status: "reserved"; readonly grant: AllocationGrant }
  | { readonly status: "refused" | "idle" | "replay" }
)
export interface AllocationState {
  readonly version: number
  readonly pools: readonly WorkPool[]
  readonly cursor?: SelectionCursor
  readonly queued: readonly (WorkCandidate & AllocationRequest)[]
  readonly held: readonly {
    readonly grant: AllocationGrant
    readonly parkedFor?: string
    readonly phase: "reserved" | "inflight" | "running" | "unknown"
  }[]
}
export interface Allocator {
  configure(version: number, pools: readonly WorkPool[]): void
  enqueue(request: AllocationRequest): number
  cancel(requestId: string, identity: AllocationIdentity): boolean
  step(cycle: AllocationCycle, nowMs: number, accept?: (grant: AllocationGrant) => boolean,
    blocked?: readonly { readonly id: string; readonly code: string }[]): AllocationStep
  claim(grant: AllocationGrant, nowMs: number, identity: AllocationIdentity): boolean
  park(grant: AllocationGrant, wait: { readonly child: AllocationRequest; readonly turnReleased: true },
    identity: AllocationIdentity): boolean
  observe(grant: AllocationGrant, evidence: "running" | "unknown" | "not-started" | "exited",
    identity: AllocationIdentity): boolean
  read(): AllocationState
  close(): void
}
export declare function openAllocator(source: string | Connection, authority: string): Allocator
